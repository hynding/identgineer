import { Build, Component, Prop, State, h } from "@stencil/core";
import type { IdentityClient, IdentityState } from "@identgineer/identity";
import { restoreSession } from "../../account/session";
import { splitAfter, timeOf } from "../../sandbox/mock-common/text-breaks";
import type { ProfileClient } from "@identgineer/components";
import { createDemoClient, demoProfileClient } from "../../sandbox/identity-demo/demo-client";
import { mailStates, nextChange } from "../../sandbox/identity-demo/mail-state";
import {
  ACCOUNTS_PER_PAGE,
  DEMO_ACCOUNT,
  RESET_CODE_MINUTES,
  SESSIONS_PER_ACCOUNT,
  createMockBackend,
  type MockBackend,
} from "../../sandbox/mock-backend";
import { SiteShell } from "../../shell/site-shell";

/** The newest requests the page lists; the backend keeps more. */
const SHOWN_REQUESTS = 30;

/** Said after each "Start again", by a node made anew each time so the same words are heard again. */
const RESTARTED =
  "Started again. Only the demo account is left, and every session and mail is gone.";

/** Said by the page itself: the client reads the backend's refusal of a full demo as a failure it cannot name. */
const ACCOUNTS_FULL = `The demo holds ${String(ACCOUNTS_PER_PAGE)} accounts and has no room for another. Choose Start again to clear them.`;

const DEVICE_LIMIT = `This account holds ${String(SESSIONS_PER_ACCOUNT)} sessions, the most the demo keeps. End one in the list to add another device.`;

type FormView = "sign-in" | "register" | "reset";

const FORM_VIEWS: readonly { readonly view: FormView; readonly label: string }[] = [
  { view: "sign-in", label: "Sign in" },
  { view: "register", label: "Register" },
  { view: "reset", label: "Reset password" },
];

const STEPS: readonly string[] = [
  "Sign in as the demo account, or register one of your own.",
  "Change the profile and save it, then change the password.",
  "Add another device and end its session from the list.",
  "Sign out, ask for a password reset, then copy the code from the mail below.",
];

/** The client as the library's elements take it, or nothing in the prerendered page, which has none. */
function clientOf(client: IdentityClient | undefined): { client: IdentityClient } | object {
  return client === undefined ? {} : { client };
}

/**
 * An address with a break offered after its `@` and after each `.` of its domain, so one too wide
 * for its column wraps between the mailbox and the domain, then between the domain's labels, before
 * it is broken inside a word.
 */
function addressParts(address: string) {
  return withBreaks(splitAfter(address, "@."));
}

/**
 * A route with a break offered after each `/` and `-`, so a template too long for its line is
 * broken between its segments, and each segment stays whole where it can.
 */
function breakable(route: string) {
  return withBreaks(splitAfter(route, "/-"));
}

function withBreaks(pieces: readonly string[]) {
  return pieces.flatMap((part, index) => (index === 0 ? [part] : [<wbr />, part]));
}

/**
 * The demonstration of the account flow: the library's own forms, profile and menu, given the real
 * identity client, which talks to a backend that is a function in this page (`createMockBackend`).
 * Nothing leaves the page, so the page needs no permission its policy does not give, and what a
 * visitor does is gone when the page is. The client is made in the browser only, so the prerendered
 * page shows the same structure without one.
 */
@Component({ tag: "site-identity-demo-page" })
export class SiteIdentityDemoPage {
  /** The labels the CMS gives the navigation's pages, as JSON, from the prerenderer. */
  @Prop() readonly navigation: string = "";

  @State() private identity: IdentityState = { status: "unknown" };
  @State() private form: FormView = "sign-in";
  @State() private resetMode: "request" | "complete" = "request";
  @State() private resetAsked = false;
  /** Counts what changed in the backend, so the mail and the log are drawn again. */
  @State() private revision = 0;
  @State() private now = Date.now();
  /** Remounts the profile, which lists the sessions once when it is drawn. */
  @State() private profileRun = 0;
  /** Remounts what the demo shows after "Start again", so every element starts with the new client. */
  @State() private run = 0;
  /** Whether the client has found out who is signed in, which is what the account section waits for. */
  @State() private restored = false;

  private backend: MockBackend | undefined;
  private client: IdentityClient | undefined;
  private profileClient: ProfileClient | undefined;
  private stopListening: (() => void) | undefined;
  private unsubscribe: (() => void) | undefined;
  private expiry: ReturnType<typeof setTimeout> | undefined;

  connectedCallback(): void {
    if (!Build.isBrowser) return;
    const backend = createMockBackend();
    this.backend = backend;
    this.stopListening = backend.subscribe(() => {
      this.revision += 1;
      this.scheduleExpiry();
    });
    this.start();
  }

  disconnectedCallback(): void {
    this.stopListening?.();
    this.stopListening = undefined;
    this.release();
    clearTimeout(this.expiry);
  }

  private start(): void {
    const { backend } = this;
    if (backend === undefined) return;
    const client = createDemoClient(backend);
    this.client = client;
    this.profileClient = demoProfileClient(client);
    this.identity = client.getState();
    this.unsubscribe = client.subscribe((state) => {
      // Whoever signs out next finds the first form again, not the one that signed them in.
      if (state.status === "signed-in") this.showFirstForm();
      this.identity = state;
    });
    // The page asks once, as the account's pages do, and draws the elements after the answer, so
    // the guard finds the state known and asks nothing again.
    void restoreSession(client).then(() => {
      if (this.client === client) this.restored = true;
    });
  }

  private release(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.client?.dispose();
    this.client = undefined;
    this.profileClient = undefined;
    this.restored = false;
  }

  /** Draws the mails again when the code that expires next does, so its state is never stale. */
  private scheduleExpiry(): void {
    clearTimeout(this.expiry);
    this.now = Date.now();
    const due = nextChange(this.backend?.outbox() ?? [], this.now);
    if (due === undefined) return;
    this.expiry = setTimeout(
      () => {
        this.scheduleExpiry();
      },
      Math.max(due - this.now, 0) + 1,
    );
  }

  private showFirstForm(): void {
    this.form = "sign-in";
    this.resetMode = "request";
    this.resetAsked = false;
  }

  private readonly startAgain = (): void => {
    const { backend } = this;
    if (backend === undefined) return;
    this.release();
    backend.reset();
    this.showFirstForm();
    this.run += 1;
    this.start();
  };

  private readonly addDevice = (): void => {
    const { identity, backend } = this;
    if (identity.status !== "signed-in" || backend === undefined) return;
    if (backend.addDevice(identity.user.id)) this.profileRun += 1;
  };

  /** True while a device the page added has its session open for the signed-in account: never stale. */
  private deviceNotice(): string {
    const { identity, backend } = this;
    if (identity.status !== "signed-in" || backend === undefined) return "";
    if (!backend.canAddDevice(identity.user.id)) return DEVICE_LIMIT;
    return backend.hasAddedDevice(identity.user.id)
      ? "Another device signed in. It is in the list of sessions."
      : "";
  }

  /** Whether the signed-in account has room for another session, which is what the device button asks. */
  private hasRoomForDevice(): boolean {
    const { identity, backend } = this;
    return identity.status === "signed-in" && backend?.canAddDevice(identity.user.id) === true;
  }

  /**
   * Drawn here and not with the library's alert: an alert keeps room for its icon and padding that
   * the UX modes enlarge, and with text enlarged on a phone leaves a column narrower than a word.
   */
  private renderNotice() {
    return (
      <aside class="demo-notice" aria-labelledby="demo-notice-title">
        <p class="demo-notice-title" id="demo-notice-title">
          A demo
        </p>
        <p>
          Nothing you do here is sent to any server. The accounts, sessions and mails below are made
          by a small program in this page, and they are gone when you close it or start again. The
          browser may still fetch more of this site&apos;s own script files the first time it draws
          a part of the page.
        </p>
      </aside>
    );
  }

  private renderIntroduction() {
    return (
      <section class="demo-section" aria-labelledby="demo-try">
        <h2 id="demo-try">What to try</h2>
        <ol class="demo-steps">
          {STEPS.map((step) => (
            <li>{step}</li>
          ))}
        </ol>
        <dl class="demo-credentials">
          <div>
            <dt>Username</dt>
            <dd>
              <code>{DEMO_ACCOUNT.username}</code>
            </dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>
              <code>{addressParts(DEMO_ACCOUNT.email)}</code>
            </dd>
          </div>
          <div>
            <dt>Password</dt>
            <dd>
              <code>{DEMO_ACCOUNT.password}</code>
            </dd>
          </div>
        </dl>
        <idg-button variant="secondary" onClick={this.startAgain}>
          Start again
        </idg-button>
        <p role="status" class="demo-restarted">
          {this.run === 0 ? null : <span key={this.run}>{RESTARTED}</span>}
        </p>
      </section>
    );
  }

  private renderFormChoice() {
    return (
      <div class="demo-choice" role="group" aria-label="Form">
        {FORM_VIEWS.map(({ view, label }) => (
          <idg-button
            variant={this.form === view ? "secondary" : "ghost"}
            size="sm"
            onClick={() => {
              this.form = view;
            }}
          >
            {label}
            {this.form === view ? <span class="visually-hidden"> (shown)</span> : null}
          </idg-button>
        ))}
      </div>
    );
  }

  private renderReset(client: IdentityClient | undefined) {
    return (
      <div class="demo-reset">
        <idg-password-reset
          {...clientOf(client)}
          mode={this.resetMode}
          onIdgResetRequested={() => {
            this.resetAsked = true;
          }}
        />
        {this.resetAsked && this.resetMode === "request" ? (
          <div class="demo-hint">
            <p>
              The mail with the code is in the <a href="#demo-mail">mail</a> below. It is valid for{" "}
              {RESET_CODE_MINUTES} minutes.
            </p>
            <idg-button
              variant="secondary"
              onClick={() => {
                this.resetMode = "complete";
              }}
            >
              I have the code
            </idg-button>
          </div>
        ) : null}
        {this.resetMode === "complete" ? (
          <idg-button
            variant="ghost"
            size="sm"
            onClick={() => {
              this.resetMode = "request";
              this.resetAsked = false;
            }}
          >
            Ask for another code
          </idg-button>
        ) : null}
      </div>
    );
  }

  private renderForm(client: IdentityClient | undefined) {
    switch (this.form) {
      case "sign-in":
        return <idg-sign-in {...clientOf(client)} />;
      case "register":
        return (
          <div
            class="demo-register"
            role="group"
            aria-label="Register"
            aria-describedby="demo-full"
          >
            <p class="demo-full" id="demo-full" role="status">
              {this.backend?.accountsLeft() === 0 ? ACCOUNTS_FULL : ""}
            </p>
            <idg-register {...clientOf(client)} />
          </div>
        );
      case "reset":
        return this.renderReset(client);
    }
  }

  /**
   * What the guard shows once the client knows who is signed in. The prerendered page has no client
   * and draws none of it: each element here repeats its styles in the page, which would count the
   * forms, the profile and their inputs against the page's bytes for a visitor who sees only the
   * wait.
   */
  private renderSessionParts(client: IdentityClient) {
    return [
      <div class="demo-signed-in">
        <idg-profile client={this.profileClient} key={this.profileRun} heading-level={3} />
        <div class="demo-device">
          <idg-button
            variant="secondary"
            unavailable={!this.hasRoomForDevice()}
            accessibleDescription={this.hasRoomForDevice() ? undefined : DEVICE_LIMIT}
            onClick={this.addDevice}
          >
            Sign in on another device
          </idg-button>
          <p role="status">{this.deviceNotice()}</p>
        </div>
      </div>,
      <div slot="fallback" class="demo-signed-out">
        {this.renderFormChoice()}
        <div class="demo-form">{this.renderForm(client)}</div>
      </div>,
    ];
  }

  private renderAccount() {
    const client = this.restored ? this.client : undefined;
    return (
      <section class="demo-section" aria-labelledby="demo-account">
        <h2 id="demo-account">Account</h2>
        <div class="demo-account">
          {client === undefined ? null : (
            <div class="demo-menu">
              <idg-user-menu client={client}>
                <span slot="signed-out">Not signed in</span>
              </idg-user-menu>
            </div>
          )}
          <idg-session-guard {...clientOf(client)}>
            {client === undefined ? null : this.renderSessionParts(client)}
            <p slot="pending" class="demo-pending">
              Starting the demo…
            </p>
          </idg-session-guard>
        </div>
      </section>
    );
  }

  private renderMail() {
    const entries = mailStates(this.backend?.outbox() ?? [], this.now);
    return (
      <section class="demo-section" id="demo-mail" aria-labelledby="demo-mail-title">
        <h2 id="demo-mail-title">Mail</h2>
        <p class="demo-lede">
          What the backend would have sent. A code works once, for {RESET_CODE_MINUTES} minutes, and
          a newer code to the same address replaces it.
        </p>
        {entries.length === 0 ? (
          <p class="demo-empty">No mail yet. Ask for a password reset to get one.</p>
        ) : (
          <ul class="demo-mails">
            {entries.map(({ mail, state }) => (
              <li class="demo-mail">
                <span>
                  To <bdi>{addressParts(mail.to)}</bdi> at {timeOf(mail.sentAt)}
                </span>
                <span>
                  Code <code>{mail.code}</code>
                </span>
                <span class="demo-state" data-state={state}>
                  {state}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  private renderRequests() {
    const requests = (this.backend?.requests() ?? []).slice(-SHOWN_REQUESTS);
    return (
      <section class="demo-section" aria-labelledby="demo-requests">
        <h2 id="demo-requests">Requests</h2>
        <p class="demo-lede">
          Each request the client made to the backend: its method, its route and the status of the
          answer. Nothing of what was sent is kept here.
        </p>
        {requests.length === 0 ? (
          <p class="demo-empty">No request yet.</p>
        ) : (
          <ol class="demo-log">
            {requests.map((request) => (
              <li>
                <code>{request.method}</code> <code>{breakable(request.route)}</code>{" "}
                <span>{request.status}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    );
  }

  private renderLimits() {
    return (
      <section class="demo-section" aria-labelledby="demo-limits">
        <h2 id="demo-limits">Not in this demo</h2>
        <ul class="demo-limits">
          <li>
            <strong>Third-party sign-in.</strong> It sends the browser to another site and back to a
            real backend, which this page&apos;s policy, which lets it connect to nothing, cannot
            reach.
          </li>
          <li>
            <strong>Passkeys.</strong> The client can tell whether the browser supports them, but
            the CMS has no endpoints for them, and a program in the page cannot honestly stand in
            for the device that holds a passkey, or for a server.
          </li>
          <li>
            <strong>Real password storage.</strong> The demo keeps a salted SHA-256 digest of a
            password, only so that it never holds what you typed. That is a stand-in for the demo: a
            real backend stores passwords with a slow password hash.
          </li>
          <li>
            <strong>Confirming an email.</strong> The mock does not serve those routes, so every
            account here is confirmed from the start.
          </li>
          <li>
            <strong>Many accounts.</strong> The demo holds at most {ACCOUNTS_PER_PAGE} accounts, and{" "}
            {SESSIONS_PER_ACCOUNT} sessions for each. Past the first limit a new account is refused.
            At the second, another device is refused, and a sign-in drops the oldest session. The
            sign-in and reset limits per minute are those of the CMS&apos;s defaults, so a wait you
            see is one a real backend would ask for.
          </li>
        </ul>
      </section>
    );
  }

  render() {
    return (
      <SiteShell current="/sandbox/identity/" navigation={this.navigation}>
        <div slot="hero" class="page-hero">
          <p class="eyebrow">Sandbox</p>
          <h1 id="page-title">Identity demo</h1>
          <p class="lede">
            Register, sign in, edit a profile and reset a password with the library&apos;s own
            components, against a backend that lives only in this page. The{" "}
            <a href="/sandbox/tracking/">tracking demo</a> does the same for the tracker, and the{" "}
            <a href="/sandbox/brand/">brand demo</a> for brand kits.
          </p>
        </div>
        <div class="demo">
          <p class="demo-script-note script-note">
            The demo needs JavaScript: the backend it talks to runs in your browser.
          </p>
          <div class="needs-script demo-stage">
            {this.renderNotice()}
            {this.renderIntroduction()}
            <div class="demo-run" key={this.run}>
              {this.renderAccount()}
              {this.renderMail()}
              {this.renderRequests()}
              {this.renderLimits()}
            </div>
          </div>
        </div>
      </SiteShell>
    );
  }
}
