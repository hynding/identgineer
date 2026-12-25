import { Component, Element, Event, h, Prop, State, Watch, type EventEmitter } from "@stencil/core";
import type { SignedOutDetail } from "../../identity/event-details";
import type {
  IdentityStateView,
  IdentityUserView,
  ProfileClient,
} from "../../identity/identity-types";
import { mergeLabels } from "../../identity/labels";
import { restoreOnce } from "../../identity/restore-once";
import { StateBinding } from "../../identity/state-binding";
import { systemTimers, type CountdownClock } from "../../identity/throttle-countdown";
import { headingLevel } from "../../utils/heading-level";
import { DeleteSection } from "./profile-delete";
import { DetailsSection } from "./profile-details";
import { EmailSection } from "./profile-email";
import { PROFILE_LABELS, type ProfileLabels } from "./profile-labels";
import { PasswordSection } from "./profile-password";
import type { SectionHost } from "./profile-section";
import { SessionsSection } from "./profile-sessions";
import type { ProfileSavedDetail, SessionRevokedDetail } from "./profile-types";

/** The sections sit below the page's own title, so they start at `h2`. */
const MIN_HEADING_LEVEL = 2;

/**
 * The signed-in owner's account, for the identity client it is given in `client`: their `Profile`
 * (display name, about, language, time zone and email preference), a password change, a change of
 * the account's address, the sessions of the account with a button to sign each other one out and
 * one to sign out everywhere, and the account's deletion. The address and the deletion are offered
 * only by a client that has them. Avatars are not uploaded here; the page can show the one it has
 * with `avatar-src`.
 *
 * @part details - The profile form.
 * @part details-saved - The confirmation of a saved profile.
 * @part password - The password form.
 * @part password-account - Above the password fields: whose password the change is for.
 * @part password-saved - The confirmation of a changed password.
 * @part byte-count - How many of the new password's 72 bytes are used.
 * @part email - The form asking to change the account's address.
 * @part email-current - The account's address, above that form.
 * @part email-note - Below the fields: the link and what confirming it does.
 * @part email-waiting - A change waiting for its link to be opened, with "send again" and "cancel".
 * @part email-pending - The address the link went to, and when it stops working.
 * @part email-resend - The button that sends the link again.
 * @part email-cancel - The button that cancels the change.
 * @part email-sent - The confirmation that a link was sent again or the change cancelled.
 * @part email-expired - The notice that sending again found the change expired or cancelled.
 * @part delete - The form that deletes the account.
 * @part delete-statement - What goes with the account, above that form.
 * @part sessions - The sessions and "Sign out everywhere".
 * @part session - One session.
 * @part error - The summary of a failed attempt, in each form (`role="alert"`).
 * @part throttle - The countdown while attempts are refused.
 * @part outcome - Signing out everywhere could not reach the server, or failed.
 * @part signed-out - The note shown while nobody is signed in.
 * @a11yRole A `section` landmark for each part, named by its heading (level 2 or deeper, from
 *   `heading-level`): details, password, address, sessions and deletion. The forms are native
 *   forms named by their headings; a signed-out visitor sees a note instead.
 * @a11yKeyboard Native controls in document order: Tab moves and Enter submits a form, and in
 *   each form a field left empty or refused takes focus (the first one in error). A change of
 *   address asked for moves focus to the note that says where the link went; cancelling it, back
 *   to the new address's field; so does one made or cancelled in another tab, if focus was on what
 *   it replaced. Every session but the current device's has a button to sign it out, named with the
 *   device's name for a screen reader, and there is one to sign out everywhere. Once a session is
 *   signed out its row goes, and focus moves to the next session's button, else the previous
 *   one's, else the sessions heading.
 *   While signed out nothing here takes focus, and while the client does not know yet a skeleton
 *   stands in.
 * @a11yName Each field has a visible label and its error tied to it; the current device is marked
 *   with a badge in text. A saved form, a failed attempt, a link sent again or a change cancelled,
 *   and a signed-out session are announced through an alert or a polite status.
 * @a11yAuthor Give it a `client`, set `heading-level` to follow the page, and translate `labels`.
 *   Guard the page itself: the element is not access control.
 */
@Component({
  tag: "idg-profile",
  styleUrls: [
    "../../styles/visually-hidden.css",
    "../../styles/identity-form.css",
    "../../styles/narrow-container.css",
    "profile.css",
  ],
  shadow: true,
})
export class IdgProfile {
  @Element() host!: HTMLElement;

  /** The identity client (a JavaScript property). The element never creates one. */
  @Prop() client?: ProfileClient;

  /** A picture of the owner for the avatar, such as the one their profile links to. */
  @Prop() avatarSrc?: string;

  /**
   * The level of the section headings, 2 to 6, to fit the page's outline: below a page title
   * (`h1`), 2.
   */
  @Prop({ attribute: "heading-level" }) headingLevel = MIN_HEADING_LEVEL;

  /** The text, merged over the English defaults. Assign a new object to change it. */
  @Prop() labels?: Partial<ProfileLabels>;

  /** Timers for the throttle countdown; the browser's by default. For tests. */
  @Prop() clock?: CountdownClock;

  /** Fires after the profile is saved, with the saved fields. */
  @Event() idgProfileSaved!: EventEmitter<ProfileSavedDetail>;

  /** Fires after the password is changed. It carries nothing. */
  @Event() idgPasswordChanged!: EventEmitter<void>;

  /** Fires after another session is signed out, with its id. */
  @Event() idgSessionRevoked!: EventEmitter<SessionRevokedDetail>;

  /** Fires once the account is deleted and this tab signed out. Navigating on is the page's job. */
  @Event() idgAccountDeleted!: EventEmitter<void>;

  /** Fires after "Sign out everywhere", with how it went. Navigating on is the page's job. */
  @Event() idgSignedOut!: EventEmitter<SignedOutDetail>;

  @State() private state: IdentityStateView = { status: "unknown" };
  // Bumped whenever a section changes, so the element draws it again.
  @State() private version = 0;

  private readonly sectionHost: SectionHost = {
    client: () => this.binding.current(),
    labels: () => this.text(),
    timers: () => this.clock ?? systemTimers,
    changed: () => {
      this.version += 1;
    },
  };
  private readonly details = new DetailsSection(this.sectionHost, (detail) =>
    this.idgProfileSaved.emit(detail),
  );
  private readonly password = new PasswordSection(this.sectionHost, () => {
    this.idgPasswordChanged.emit();
    // The server ended every other session.
    void this.sessions.fetch();
  });
  private readonly email = new EmailSection(this.sectionHost);
  private readonly sessions = new SessionsSection(this.sectionHost, {
    revoked: (detail) => this.idgSessionRevoked.emit(detail),
    signedOut: (detail) => this.idgSignedOut.emit(detail),
  });
  private readonly deletion = new DeleteSection(this.sectionHost, () =>
    this.idgAccountDeleted.emit(),
  );
  private readonly binding = new StateBinding<ProfileClient>((state, client) => {
    if (state.status === "unknown") void restoreOnce(client);
    this.follow(state);
  });
  private userId?: number;
  private sessionsHeading?: HTMLElement;

  connectedCallback(): void {
    this.bind();
  }

  disconnectedCallback(): void {
    this.binding.unbind();
    this.forget();
  }

  componentDidRender(): void {
    this.details.afterRender();
    this.password.afterRender();
    this.email.afterRender();
    this.deletion.afterRender();
    this.sessions.afterRender(this.sessionsHeading);
  }

  @Watch("client")
  clientChanged(): void {
    if (!this.host.isConnected) return;
    this.forget();
    this.bind();
  }

  private bind(): void {
    this.binding.bind(this.client);
    if (this.binding.current() === undefined) this.state = { status: "unknown" };
  }

  private text(): ProfileLabels {
    return mergeLabels(PROFILE_LABELS, this.labels);
  }

  // A different user (or nobody) means everything shown so far belongs to someone else.
  private follow(state: IdentityStateView): void {
    this.state = state;
    const userId = state.status === "signed-in" ? state.user.id : undefined;
    if (userId === this.userId) return;
    this.forget();
    this.userId = userId;
    if (userId === undefined) return;
    void this.details.fetch();
    void this.email.fetch();
    void this.sessions.fetch();
  }

  private forget(): void {
    this.userId = undefined;
    this.details.reset();
    this.password.reset();
    this.email.reset();
    this.sessions.reset();
    this.deletion.reset();
  }

  private locale(): string | undefined {
    const lang = this.host.closest("[lang]")?.getAttribute("lang") ?? "";
    return lang === "" ? undefined : lang;
  }

  private renderSignedIn(user: IdentityUserView, labels: ProfileLabels) {
    const name = this.details.profile?.displayName ?? user.username;
    const Heading = `h${String(Math.max(MIN_HEADING_LEVEL, headingLevel(this.headingLevel, MIN_HEADING_LEVEL)))}`;
    return [
      <section class="section" aria-labelledby="details-heading">
        <div class="owner">
          <idg-avatar name={name} src={this.avatarSrc} alt="" size="lg" />
          <Heading class="heading" id="details-heading">
            {labels.detailsHeading}
          </Heading>
        </div>
        {this.details.render(user, labels)}
      </section>,
      <section class="section" aria-labelledby="password-heading">
        <Heading class="heading" id="password-heading">
          {labels.passwordHeading}
        </Heading>
        {this.password.render(user, labels)}
      </section>,
      this.email.offered() ? (
        <section class="section" aria-labelledby="email-heading">
          <Heading class="heading" id="email-heading">
            {labels.emailHeading}
          </Heading>
          {this.email.render(user, labels, this.locale())}
        </section>
      ) : null,
      <section class="section" aria-labelledby="sessions-heading">
        {/* Focus comes here when the last session that could be ended is gone, and only by script. */}
        <Heading
          class="heading"
          id="sessions-heading"
          tabindex="-1"
          ref={(element?: HTMLElement) => (this.sessionsHeading = element)}
        >
          {labels.sessionsHeading}
        </Heading>
        {this.sessions.render(labels, this.locale())}
      </section>,
      this.binding.current()?.deleteAccount === undefined ? null : (
        <section class="section" aria-labelledby="delete-heading">
          <Heading class="heading" id="delete-heading">
            {labels.deleteHeading}
          </Heading>
          {this.deletion.render(labels)}
        </section>
      ),
    ];
  }

  render() {
    const labels = this.text();
    const state = this.state;
    let content;
    if (state.status === "signed-in") content = this.renderSignedIn(state.user, labels);
    else if (state.status === "signed-out") {
      content = (
        <p class="note" part="signed-out">
          {labels.signedOut}
        </p>
      );
    } else content = <idg-skeleton class="placeholder" lines={6} />;
    return (
      <div class="identity narrow-container">
        {this.sessions.renderOutcome(labels)}
        {content}
      </div>
    );
  }
}
