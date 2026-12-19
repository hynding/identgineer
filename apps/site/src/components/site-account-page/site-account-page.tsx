import { Build, Component, Listen, Prop, State, h } from "@stencil/core";
import { IdentityError, type IdentityClient, type IdentityState } from "@identgineer/identity";
import { validatedSource, type DashboardSource } from "@identgineer/components";
import {
  createCmsDashboardSource,
  createCmsPropertyManager,
  type CmsPropertyManager,
} from "@identgineer/tracking/dashboard";
import { accessOf, type Access, type AccessInput } from "../../account/access";
import type { SiteBackend } from "../../account/backend";
import { pageBackend } from "../../account/page-backend";
import { takeEmailCode } from "../../account/email-code";
import { takeResetCode, type LinkCode, type ResetCode } from "../../account/reset-code";
import { RESET_MARK } from "../../account/reset-mark";
import { pageIdentity, restoreSession } from "../../account/session";
import { accountRoutes, type AccountRoute, type AccountView } from "../../routes";
import { SiteShell } from "../../shell/site-shell";

type SignOutOutcome = NonNullable<AccessInput["signOut"]>;

/** How asking for the confirmation link again went. */
type ResendState = "idle" | "sending" | "sent" | "invalid" | "throttled" | "failed";

/** What the request for the confirmation link again says, the same whether an account waits or not. */
const RESEND_SAID: Readonly<Record<Exclude<ResendState, "idle" | "sending" | "invalid">, string>> =
  {
    sent: "If an account at this address waits for confirmation, a new link is on its way.",
    throttled: "Too many requests from here. Wait a minute, then try again.",
    failed: "The server could not be reached. Try again in a moment.",
  };

/** Where the confirmation of a new address is: not sent yet, under way, or how it ended. */
type EmailOutcome =
  | { readonly kind: "ready" | "confirming" | "refused" | "failed" }
  | { readonly kind: "confirmed"; readonly email: string };

/** What each page is for, under its title. */
const LEDES: Readonly<Record<AccountView, string>> = {
  "sign-in": "Sign in to see your profile, the sites you track and their dashboard.",
  register: "An account tracks your own sites with consent-first analytics.",
  reset: "Forgotten it? Ask for a link to set a new one.",
  email: "The link you were sent makes its address your account's once you confirm it here.",
  profile: "Your profile, your password and the devices you are signed in on.",
  properties: "The sites and apps your account tracks.",
  dashboard: "How one of your sites is visited, over a day, a week or a month.",
};

/** The signed-in pages, linked from each other. */
const SIGNED_IN_PAGES = accountRoutes().filter((route) => route.access === "signed-in");

/** The client as the library's forms take it, or nothing in the prerendered page, which has none. */
function clientOf(client: IdentityClient | undefined): { client: IdentityClient } | object {
  return client === undefined ? {} : { client };
}

/** The pages that are a form for a visitor who is signed out. */
const FORM_VIEWS: readonly AccountView[] = ["sign-in", "register", "reset", "email"];

function routeOf(view: string): AccountRoute | undefined {
  return accountRoutes().find((route) => route.view === view);
}

/**
 * An email address with a break offered after its last `@`, so an address too wide for its column
 * wraps between the mailbox and the domain before it is broken inside a word.
 */
function emailParts(email: string) {
  const at = email.lastIndexOf("@");
  if (at < 0) return email;
  return [email.slice(0, at + 1), <wbr />, email.slice(at + 1)];
}

/** The code the reset form is prerendered with, which no address gives it: see `renderReset`. */
const UNREAD_CODE = "unread";

/**
 * Every page of the account: the shell, a title, and what the visitor may see. The page is one
 * visitor's, so nothing of it is prerendered but the shell, the title and what the page needs: the
 * prerendered page waits for the browser to know who is signed in, and says without JavaScript that
 * it needs it, or in a build without a backend that this build has none. What is shown follows
 * `accessOf`; the forms and figures are the library's own elements, given the page's one identity
 * client.
 */
@Component({ tag: "site-account-page" })
export class SiteAccountPage {
  /** The labels the CMS gives the navigation's pages, as JSON, from the prerenderer. */
  @Prop() readonly navigation: string = "";

  /** Which of the account's pages this is, from the prerenderer. */
  @Prop() readonly view: string = "";

  @State() private identity: IdentityState = { status: "unknown" };
  @State() private unreachable = false;
  @State() private retrying = false;
  @State() private signOut: SignOutOutcome | undefined;
  @State() private passwordReset = false;
  @State() private registeredHere = false;
  @State() private emailOutcome: EmailOutcome = { kind: "ready" };
  @State() private resend: ResendState = "idle";

  private backend: SiteBackend | undefined;
  private client: IdentityClient | undefined;
  private source: DashboardSource | undefined;
  private manager: CmsPropertyManager | undefined;
  private resetCode: ResetCode = { kind: "none" };
  private emailCode: LinkCode = { kind: "none" };
  private emailResult: HTMLElement | undefined;
  private resendInput: HTMLIdgInputElement | undefined;
  private focusEmailResult = false;
  private redirected = false;
  /**
   * Set while a sign-out from this page is under way. The card with the button is gone at once (the
   * visitor is signed out here before the server answers), so it is drawn nowhere; it keeps clicks
   * that came before that render from starting a second sign-out.
   */
  private signingOut = false;
  private unsubscribe: (() => void) | undefined;

  connectedCallback(): void {
    this.backend = pageBackend();
    if (!Build.isBrowser) return;
    // Before anything else, so the code is in the address for no longer than the page takes to run.
    if (this.view === "reset") this.resetCode = takeResetCode(location, history);
    if (this.view === "email") this.emailCode = takeEmailCode(location, history);
    if (this.backend === undefined) return;
    const client = pageIdentity(this.backend);
    this.client = client;
    this.source = validatedSource(
      createCmsDashboardSource({ baseUrl: this.backend.baseUrl, fetch: client.authorizedFetch }),
    );
    this.manager = createCmsPropertyManager({
      baseUrl: this.backend.baseUrl,
      fetch: client.authorizedFetch,
    });
    this.identity = client.getState();
    this.unsubscribe = client.subscribe((state) => {
      // Signed in after the page knew the visitor as signed out: on the registration page, that is
      // the registration's own session.
      if (this.view === "register" && this.identity.status === "signed-out") {
        this.registeredHere = state.status === "signed-in";
      }
      this.identity = state;
    });
    window.addEventListener("online", this.retry);
    void this.restore(false);
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    window.removeEventListener("online", this.retry);
  }

  // The page draws what the head's mark asked the stylesheet for, so the mark has done its work.
  componentDidLoad(): void {
    document.documentElement.removeAttribute(RESET_MARK);
  }

  componentDidRender(): void {
    if (this.focusEmailResult) {
      this.focusEmailResult = false;
      this.emailResult?.focus();
    }
    const access = this.access();
    if (access?.kind === "redirect" && !this.redirected) {
      this.redirected = true;
      location.replace(access.to);
    }
  }

  /** A sign-out made by an element of the page (the profile's "Sign out everywhere"). */
  @Listen("idgSignedOut")
  protected signedOutHere(event: CustomEvent<{ readonly outcome: SignOutOutcome }>): void {
    this.signOut = event.detail.outcome;
  }

  /** The profile deleted the account, which signed this tab out: go on as after a sign-out. */
  @Listen("idgAccountDeleted")
  protected accountDeleted(): void {
    this.signOut = "signed-out";
  }

  @Listen("idgPasswordReset")
  protected resetDone(): void {
    this.passwordReset = true;
  }

  private async restore(retry: boolean): Promise<void> {
    const client = this.client;
    if (client === undefined) return;
    this.retrying = retry;
    const outcome = await restoreSession(client, { retry });
    this.retrying = false;
    this.unreachable = outcome === "unreachable";
  }

  private readonly retry = (): void => {
    if (this.unreachable && !this.retrying) void this.restore(true);
  };

  private readonly signOutHere = async (): Promise<void> => {
    const client = this.client;
    if (client === undefined || this.signingOut) return;
    this.signingOut = true;
    try {
      this.signOut = (await client.signOut()).outcome;
    } catch {
      this.signOut = "server-unreachable";
    } finally {
      this.signingOut = false;
    }
  };

  /**
   * Confirms the new address with the link's code, which is sent nowhere else and written nowhere
   * in the page. strapi-php, the backend the site goes live on (docs/GOING-LIVE.md), signs out every
   * session of the account, this tab's too, which the page says; local Strapi revokes refresh
   * tokens alone (cms/protected/README.md).
   */
  private readonly confirmEmail = async (): Promise<void> => {
    const { client, emailCode } = this;
    if (client === undefined || emailCode.kind !== "code") return;
    if (this.emailOutcome.kind === "confirming") return;
    this.emailOutcome = { kind: "confirming" };
    try {
      const { email } = await client.confirmEmailChange({ code: emailCode.code });
      this.emailOutcome = { kind: "confirmed", email };
    } catch (error) {
      const refused =
        error instanceof IdentityError &&
        (error.code === "invalid-credentials" || error.code === "validation");
      this.emailOutcome = { kind: refused ? "refused" : "failed" };
    }
    this.focusEmailResult = true;
  };

  private access(): Access | undefined {
    const route = routeOf(this.view);
    if (route === undefined) return undefined;
    const { identity } = this;
    return accessOf({
      route,
      backend: this.backend !== undefined,
      status: identity.status,
      unreachable: this.unreachable,
      search: Build.isBrowser ? location.search : "",
      ...(identity.status === "signed-out" ? { reason: identity.reason } : {}),
      ...(this.signOut === undefined ? {} : { signOut: this.signOut }),
      registeredHere: this.registeredHere,
    });
  }

  private renderSignedInNavigation(route: AccountRoute) {
    if (route.access !== "signed-in" || this.backend === undefined) return null;
    return (
      <nav class="account-pages" aria-label="Your account">
        <ul>
          {SIGNED_IN_PAGES.map((page) => (
            <li>
              <a href={page.path} aria-current={page.path === route.path ? "page" : undefined}>
                {page.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    );
  }

  private renderNoBackend() {
    return (
      <idg-alert class="account-notice" variant="info">
        <span slot="title">This build has no backend</span>
        The account's pages talk to the CMS a build of this site is given, and this one was built
        without one, so nothing here can sign in.{" "}
        <a href="/docs/getting-started/">Getting started</a> says how to run the CMS and build the
        site against it.
      </idg-alert>
    );
  }

  /** What stands in the page while the browser finds out who is signed in, and without a script. */
  private renderWaiting(text: string) {
    return [
      <p class="account-waiting needs-script" role="status">
        {text}
      </p>,
      <p class="account-script-note script-note">
        This page needs JavaScript: signing in and reading your account happen in your browser, with
        the CMS this site is built with. Every other page reads and works without it.
      </p>,
    ];
  }

  private renderUnreachable() {
    return (
      <div class="account-notice">
        <idg-alert variant="warning">
          <span slot="title">The server could not be reached</span>
          Whether you are signed in cannot be told until it answers. Check your connection and try
          again.
        </idg-alert>
        <idg-button variant="secondary" loading={this.retrying} onClick={this.retry}>
          Try again
        </idg-button>
      </div>
    );
  }

  private renderSignedOutUnreachable() {
    return (
      <div class="account-notice">
        <idg-alert variant="warning">
          <span slot="title">Signed out here, not on the server</span>
          You are signed out of this browser, but the server could not be reached, so the session
          may stay active on it until it expires.
        </idg-alert>
        <idg-button href="/account/sign-in/">Sign in again</idg-button>
      </div>
    );
  }

  /**
   * Asks for the email that confirms an account again. The answer says the same whether or not an
   * account waits at the address, and the hint is shown to everyone, not after a refused sign-in.
   */
  private readonly resendConfirmation = async (event: Event): Promise<void> => {
    event.preventDefault();
    const client = this.client;
    if (client === undefined || this.resend === "sending") return;
    const email = (this.resendInput?.value ?? "").trim();
    this.resend = "sending";
    try {
      await client.resendConfirmation({ email });
      this.resend = "sent";
    } catch (error) {
      const code = error instanceof IdentityError ? error.code : undefined;
      this.resend =
        code === "validation" ? "invalid" : code === "throttled" ? "throttled" : "failed";
      if (this.resend === "invalid") void this.resendInput?.setFocus();
    }
  };

  private renderResend() {
    const { resend } = this;
    const said =
      resend === "idle" || resend === "sending" || resend === "invalid" ? "" : RESEND_SAID[resend];
    return (
      <details class="account-resend">
        <summary>Never got the email that confirms your account?</summary>
        <form noValidate onSubmit={(event) => void this.resendConfirmation(event)}>
          <idg-field
            label="Email"
            error={
              resend === "invalid" ? "Enter an email address, such as name@example.com." : undefined
            }
          >
            <idg-input
              name="resendEmail"
              type="email"
              autocomplete="email"
              autocapitalize="none"
              spellcheck="false"
              ref={(element) => (this.resendInput = element)}
            />
          </idg-field>
          <idg-button type="submit" variant="secondary" loading={resend === "sending"}>
            Send the link again
          </idg-button>
          <p role="status">{said}</p>
        </form>
      </details>
    );
  }

  private renderSignIn(client: IdentityClient | undefined) {
    return (
      <div class="account-form">
        <idg-sign-in {...clientOf(client)}>
          <a slot="reset" href="/account/reset/">
            Forgot your password?
          </a>
          <a slot="register" href="/account/register/">
            Create an account
          </a>
        </idg-sign-in>
        {this.renderResend()}
      </div>
    );
  }

  private renderRegister(client: IdentityClient | undefined) {
    return (
      <div class="account-form">
        <idg-register {...clientOf(client)}>
          <a slot="sign-in" href="/account/sign-in/">
            Already have an account? Sign in
          </a>
        </idg-register>
      </div>
    );
  }

  /**
   * A session that came back in the answer's body (a registration's, a password reset's) lives in
   * this page only, so the visitor is asked to sign in to keep it on every page.
   */
  private renderThisPageOnly(title: string) {
    return (
      <div class="account-notice">
        <idg-alert variant="info">
          <span slot="title">{title}</span>
          You are signed in on this page only. Sign in to use your account on every page of the
          site.
        </idg-alert>
        <idg-button href="/account/sign-in/">Sign in</idg-button>
      </div>
    );
  }

  // What the page draws for each code the address can hold is all drawn, and what the page does not
  // need is hidden: the page is prerendered before anyone has opened it, and the stylesheet draws
  // what the address asks for from the first paint, by the mark the head's script sets
  // (`RESET_MARK`), until the page has drawn it, so nothing is added or taken away as it hydrates. The form that sets a
  // password is drawn on the server with a code, as it is drawn when the page has one, without the
  // field for one; the code itself only ever comes from the address.
  private renderReset(client: IdentityClient | undefined) {
    const code = this.resetCode;
    return (
      <div class="account-form">
        <idg-alert variant="warning" class="reset-invalid" hidden={code.kind !== "invalid"}>
          <span slot="title">This link is not a reset link</span>
          Ask for a new one below, and open the link in the email it sends.
        </idg-alert>
        <idg-password-reset
          {...clientOf(client)}
          mode="complete"
          code={code.kind === "code" ? code.code : Build.isBrowser ? undefined : UNREAD_CODE}
          hidden={code.kind !== "code"}
        >
          <a slot="request" href="/account/reset/">
            Ask for a new link
          </a>
        </idg-password-reset>
        <idg-password-reset {...clientOf(client)} mode="request" hidden={code.kind === "code"}>
          <a slot="sign-in" href="/account/sign-in/">
            Back to sign in
          </a>
        </idg-password-reset>
        {this.passwordReset ? this.renderThisPageOnly("Your password is changed") : null}
      </div>
    );
  }

  /** The outcome of a link, which takes focus once it is the answer to the button. */
  private renderEmailResult(variant: "success" | "warning", title: string, body: unknown) {
    return (
      <div
        class="account-notice account-email-result"
        tabindex="-1"
        ref={(element) => (this.emailResult = element)}
      >
        <idg-alert variant={variant}>
          <span slot="title">{title}</span>
          {body}
        </idg-alert>
      </div>
    );
  }

  private renderNewLink(lead: string) {
    return [
      `${lead} Ask for a new one from `,
      <a href="/account/">your account</a>,
      ", and open the link in the latest email it sends.",
    ];
  }

  // The prerendered page has no address to read, so it is drawn as for the link a visitor opens, one
  // with a code: only a link without one changes the page as it hydrates.
  private renderEmail() {
    const outcome = this.emailOutcome;
    if (Build.isBrowser && this.emailCode.kind !== "code") {
      return this.renderEmailResult(
        "warning",
        "This link is not a link to confirm an address",
        this.renderNewLink("Its address holds no code the account's pages send."),
      );
    }
    if (outcome.kind === "confirmed") {
      return this.renderEmailResult("success", "Your address is changed", [
        <p>
          The account's address is now <bdi>{emailParts(outcome.email)}</bdi>.
        </p>,
        <p>
          Every session of the account is signed out, this one too: sign in with the new address.
        </p>,
        <idg-button href="/account/sign-in/">Sign in</idg-button>,
      ]);
    }
    if (outcome.kind === "refused") {
      return this.renderEmailResult(
        "warning",
        "This link is not valid, or has expired",
        this.renderNewLink("A link works once, for 30 minutes, and only the latest one sent."),
      );
    }
    return (
      <div class="account-form account-email">
        {outcome.kind === "failed"
          ? this.renderEmailResult(
              "warning",
              "The address could not be confirmed",
              "The server could not be reached, or asked to wait. Try again in a moment.",
            )
          : null}
        {/* Two short paragraphs, not one long one: drawn once the page has hydrated, a block larger
            than the title's would be the page's largest paint, seconds after the first. */}
        <p>Confirming makes the address this link was sent to your account's.</p>
        <p>It signs out every session of the account, this one too.</p>
        <idg-button
          loading={outcome.kind === "confirming"}
          onClick={() => void this.confirmEmail()}
        >
          Confirm the new address
        </idg-button>
      </div>
    );
  }

  private renderProfile(client: IdentityClient) {
    const { identity } = this;
    if (identity.status !== "signed-in") return null;
    return (
      <div class="account-profile">
        <section class="account-card" aria-labelledby="signed-in-title">
          <h2 id="signed-in-title">Signed in</h2>
          <dl class="account-facts">
            <div>
              <dt>Username</dt>
              <dd>
                <bdi>{identity.user.username}</bdi>
              </dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>
                <bdi>{emailParts(identity.user.email)}</bdi>
              </dd>
            </div>
          </dl>
          <idg-button variant="secondary" onClick={() => void this.signOutHere()}>
            <idg-icon slot="start" name="lock" />
            Sign out
          </idg-button>
        </section>
        <idg-profile client={client} heading-level={2} />
      </div>
    );
  }

  private renderView(route: AccountRoute) {
    const { client, source, backend } = this;
    if (client === undefined || source === undefined || backend === undefined) return null;
    switch (route.view) {
      case "sign-in":
        return this.renderSignIn(client);
      case "register":
        return this.renderRegister(client);
      case "reset":
        return this.renderReset(client);
      case "email":
        return this.renderEmail();
      case "profile":
        return this.renderProfile(client);
      case "properties":
        return <site-properties-view source={source} backend={backend} manager={this.manager} />;
      case "dashboard":
        return <site-dashboard-view source={source} />;
    }
  }

  /** The form of a page that is one, drawn whether or not the browser has shown it yet. */
  private renderForm(route: AccountRoute) {
    switch (route.view) {
      case "sign-in":
        return this.renderSignIn(this.client);
      case "register":
        return this.renderRegister(this.client);
      case "email":
        return this.renderEmail();
      default:
        return this.renderReset(this.client);
    }
  }

  /** What stands over a form while it is not shown: the wait, or a notice that it cannot be. */
  private renderOverForm(access: Access) {
    switch (access.kind) {
      case "checking":
      case "redirect":
        return this.renderWaiting("Checking whether you are signed in…");
      case "signing-out":
        return this.renderWaiting("Signing out…");
      case "unreachable":
        return this.renderUnreachable();
      case "signed-out-unreachable":
        return this.renderSignedOutUnreachable();
      case "show":
        // The prerendered page, which has no client: the browser draws the form.
        return this.client === undefined ? this.renderWaiting("Loading the form…") : null;
      default:
        return null;
    }
  }

  /**
   * A form is in the page whether it is shown or not, hidden under what stands over it until the
   * browser knows nobody is signed in, so the place it takes is the form's own, in every font and at
   * every width, and the footer under it never moves when the form is shown. The prerendered page
   * has the form too, without a client, and a visitor without a script does not see it.
   */
  private renderFormStage(route: AccountRoute, access: Access) {
    const over = this.renderOverForm(access);
    return [
      <div class="account-stage">
        <div
          class={{ "account-stage-form": true, "needs-script": true, "is-covered": over !== null }}
        >
          {this.renderForm(route)}
        </div>
        {over}
      </div>,
      access.kind === "registered" ? this.renderThisPageOnly("Your account is ready") : null,
    ];
  }

  private renderBody(route: AccountRoute, access: Access) {
    if (FORM_VIEWS.includes(route.view) && access.kind !== "no-backend") {
      return this.renderFormStage(route, access);
    }
    switch (access.kind) {
      case "no-backend":
        return this.renderNoBackend();
      case "checking":
      case "redirect":
        return this.renderWaiting("Checking whether you are signed in…");
      case "signing-out":
        return this.renderWaiting("Signing out…");
      case "unreachable":
        return this.renderUnreachable();
      case "signed-out-unreachable":
        return this.renderSignedOutUnreachable();
      case "registered":
        return null;
      case "show":
        // In the prerendered page the show of the password reset still waits for the browser.
        return this.client === undefined
          ? this.renderWaiting("Loading the form…")
          : this.renderView(route);
    }
  }

  render() {
    const route = routeOf(this.view);
    const access = this.access();
    if (route === undefined || access === undefined) return null;
    return (
      <SiteShell current={route.path} navigation={this.navigation}>
        <div slot="hero" class="page-hero">
          <p class="eyebrow">{route.view === "dashboard" ? "Dashboard" : "Account"}</p>
          <h1 id="page-title">{route.title}</h1>
          <p class="lede">{LEDES[route.view]}</p>
        </div>
        <div class="account">
          {this.renderSignedInNavigation(route)}
          {this.renderBody(route, access)}
        </div>
      </SiteShell>
    );
  }
}
