import { h } from "@stencil/core";
import { Attempts } from "../../identity/attempts";
import { SummaryView } from "../../identity/feedback-view";
import {
  clearControls,
  containInnerEvents,
  focusFirstInvalid,
  rawValue,
  trimmedValue,
  type ValueControl,
} from "../../identity/form-controls";
import { FormFeedback } from "../../identity/form-feedback";
import { readIdentityError } from "../../identity/identity-error";
import type { IdentityUserView, PendingEmailChangeView } from "../../identity/identity-types";
import { templateParts } from "../../identity/labels";
import { LookAgain } from "./look-again";
import type { ProfileLabels } from "./profile-labels";
import type { LoadState, SectionHost } from "./profile-section";
import { formatTime } from "./profile-values";

const FIELDS = ["newEmail", "emailPassword"] as const;
type Field = (typeof FIELDS)[number];

/** Text with its `{values}` each in a `bdi`, so an address reads in its own direction. */
const filled = (template: string, values: Readonly<Record<string, string>>) =>
  templateParts(template, values).map((part) =>
    typeof part === "string" ? part : <bdi>{part.value}</bdi>,
  );

/**
 * Changing the account's address: the new address and the current password ask for a link to the
 * new address; until it is opened the change waits, and can be sent again or cancelled. The
 * password is read from its input when the form is sent and emptied after every attempt. The change
 * may be sent again, cancelled or confirmed in another tab or on another device, so it is looked up
 * again when the tab is seen again and when another tab says it changed (`LookAgain`).
 */
export class EmailSection {
  readonly feedback: FormFeedback;
  pending = false;
  waiting: PendingEmailChangeView | null = null;
  load: LoadState = "loading";

  private readonly attempts = new Attempts();
  private readonly controls: Partial<Record<Field, ValueControl>> = {};
  private note: HTMLElement | undefined;
  private form: HTMLElement | undefined;
  private actions: HTMLElement | undefined;
  private looking = false;
  private readonly again = new LookAgain({
    look: () => this.lookAgain(),
    busy: () => this.pending || this.looking || this.load === "loading",
  });
  private done:
    { readonly key: number; readonly text: string; readonly ended?: boolean } | undefined;
  private focus: "invalid" | "waiting" | "newEmail" | undefined;

  constructor(private readonly host: SectionHost) {
    this.feedback = new FormFeedback(host.changed);
  }

  /** Whether the client offers the change at all. */
  offered(): boolean {
    return this.host.client()?.requestEmailChange !== undefined;
  }

  async fetch(): Promise<void> {
    const client = this.host.client();
    if (client?.pendingEmailChange === undefined) return;
    const attempt = this.attempts.start();
    this.load = "loading";
    if (this.offered()) this.again.start(this.host.timers(), client.subscribeEmailChange);
    this.host.changed();
    try {
      const waiting = await client.pendingEmailChange();
      if (!this.attempts.isCurrent(attempt)) return;
      this.waiting = waiting;
      this.load = "ready";
    } catch {
      if (!this.attempts.isCurrent(attempt)) return;
      this.load = "failed";
    } finally {
      this.host.changed();
      this.again.settled();
    }
  }

  /**
   * Looks up the change again without a sign of it: nothing is drawn unless the answer differs, and
   * a look that fails, or that an action of the visitor overtakes, changes nothing.
   */
  private async lookAgain(): Promise<void> {
    const client = this.host.client();
    if (client?.pendingEmailChange === undefined) return;
    const attempt = this.attempts.start();
    this.looking = true;
    try {
      const waiting = await client.pendingEmailChange();
      if (this.attempts.isCurrent(attempt)) this.show(waiting);
    } catch {
      // What is shown stands: the next look may tell.
    } finally {
      this.looking = false;
      this.again.settled();
    }
  }

  private show(waiting: PendingEmailChangeView | null): void {
    const shown = this.waiting;
    const same = shown?.email === waiting?.email && shown?.expiresAt === waiting?.expiresAt;
    if (same && this.load === "ready") return;
    if ((shown === null) !== (waiting === null)) {
      // An address or a password being typed is not taken away: sent, it replaces that change.
      if (Object.values(this.controls).some((control) => rawValue(control) !== "")) return;
      // Focus goes with the form or the note it is on, so it is moved to what takes their place.
      if (this.focused()) this.focus = waiting === null ? "newEmail" : "waiting";
      this.done = undefined;
      this.feedback.clear();
    }
    this.waiting = waiting;
    this.load = "ready";
    this.host.changed();
  }

  /** Whether focus is on what the section draws, which a change that comes or goes replaces. */
  private focused(): boolean {
    const drawn = this.waiting === null ? this.form : this.actions;
    const root = drawn?.getRootNode() as Partial<ShadowRoot> | undefined;
    return drawn?.contains(root?.activeElement ?? null) === true;
  }

  reset(): void {
    this.again.stop();
    this.attempts.cancel();
    this.pending = false;
    this.waiting = null;
    this.load = "loading";
    this.done = undefined;
    this.feedback.reset();
    clearControls(Object.values(this.controls));
  }

  afterRender(): void {
    const focus = this.focus;
    this.focus = undefined;
    if (focus === "waiting") this.note?.focus();
    else if (focus === "newEmail") void this.controls.newEmail?.setFocus?.();
    else if (focus === "invalid") {
      focusFirstInvalid(
        FIELDS.map((field) => [field, this.controls[field]] as const),
        this.feedback.fieldErrors,
      );
    }
  }

  private handleSubmit = (event: Event): void => {
    event.preventDefault();
    void this.submit();
  };

  private errors(labels: ProfileLabels, email: string, password: string, current: string) {
    const newEmail =
      email === ""
        ? labels.newEmailRequired
        : email.toLowerCase() === current.toLowerCase()
          ? labels.newEmailUnchanged
          : undefined;
    return {
      ...(newEmail === undefined ? {} : { newEmail }),
      ...(password === "" ? { emailPassword: labels.currentPasswordRequired } : {}),
    };
  }

  private async submit(): Promise<void> {
    const client = this.host.client();
    const state = client?.getState();
    if (this.pending || client?.requestEmailChange === undefined || state?.status !== "signed-in") {
      return;
    }
    const labels = this.host.labels();
    const email = trimmedValue(this.controls.newEmail);
    const password = rawValue(this.controls.emailPassword);
    const errors = this.errors(labels, email, password, state.user.email);
    if (Object.keys(errors).length > 0) {
      this.feedback.markFields(errors);
      this.focus = "invalid";
      return;
    }
    const attempt = this.attempts.start();
    this.pending = true;
    this.done = undefined;
    this.feedback.clear();
    try {
      const waiting = await client.requestEmailChange({ email, password });
      if (!this.attempts.isCurrent(attempt)) return;
      clearControls(Object.values(this.controls));
      this.waiting = waiting;
      this.focus = "waiting";
    } catch (error) {
      if (!this.attempts.isCurrent(attempt)) return;
      clearControls([this.controls.emailPassword]);
      const failure = readIdentityError(error);
      if (failure.code === "validation" && failure.fields.includes("email")) {
        this.feedback.markFields({ newEmail: labels.newEmailInvalid });
        this.focus = "invalid";
      } else {
        this.feedback.fail(failure, client, this.host.timers(), labels);
      }
    } finally {
      if (this.attempts.isCurrent(attempt)) this.pending = false;
      this.host.changed();
      this.again.settled();
    }
  }

  /** Resends the link, or cancels the change, and says how it went. */
  private async act(action: "resend" | "cancel"): Promise<void> {
    const client = this.host.client();
    if (this.pending || client?.resendEmailChange === undefined) return;
    if (client.cancelEmailChange === undefined) return;
    const labels = this.host.labels();
    const attempt = this.attempts.start();
    this.pending = true;
    this.done = undefined;
    this.feedback.clear();
    try {
      if (action === "resend") {
        const waiting = await client.resendEmailChange();
        // Assigned only while current: a resend that ends after the account changed is not its.
        if (!this.attempts.isCurrent(attempt)) return;
        this.waiting = waiting;
        if (waiting === null) {
          this.done = { key: attempt, text: labels.emailChangeEnded, ended: true };
          this.focus = "newEmail";
        } else this.done = { key: attempt, text: labels.emailResent };
      } else {
        await client.cancelEmailChange();
        if (!this.attempts.isCurrent(attempt)) return;
        this.waiting = null;
        this.done = { key: attempt, text: labels.emailChangeCancelled };
        this.focus = "newEmail";
      }
    } catch (error) {
      if (!this.attempts.isCurrent(attempt)) return;
      this.feedback.fail(readIdentityError(error), client, this.host.timers(), labels);
    } finally {
      if (this.attempts.isCurrent(attempt)) this.pending = false;
      this.host.changed();
      this.again.settled();
    }
  }

  private renderDone() {
    const done = this.done;
    return done === undefined ? null : (
      <idg-alert
        key={done.key}
        part={done.ended === true ? "email-expired" : "email-sent"}
        variant={done.ended === true ? "warning" : "success"}
      >
        {done.text}
      </idg-alert>
    );
  }

  private renderSummary(labels: ProfileLabels) {
    return (
      <SummaryView
        feedback={this.feedback}
        labels={labels}
        messages={{
          "invalid-credentials": labels.errorCurrentPassword,
          unauthorized: labels.errorUnauthorized,
        }}
        retry
      />
    );
  }

  private renderWaiting(
    waiting: PendingEmailChangeView,
    user: IdentityUserView,
    labels: ProfileLabels,
    locale: string | undefined,
  ) {
    return (
      <div class="form" part="email-waiting" ref={(element) => (this.actions = element)}>
        {this.renderSummary(labels)}
        <p class="note" part="email-pending" tabindex="-1" ref={(element) => (this.note = element)}>
          {filled(labels.emailPending, {
            email: waiting.email,
            current: user.email,
            time: formatTime(waiting.expiresAt, locale) ?? "",
          })}
        </p>
        {this.renderDone()}
        <div class="actions">
          <idg-button
            part="email-resend"
            variant="secondary"
            loading={this.pending}
            onClick={() => void this.act("resend")}
          >
            {labels.resendEmailChange}
          </idg-button>
          <idg-button
            part="email-cancel"
            variant="secondary"
            disabled={this.pending}
            onClick={() => void this.act("cancel")}
          >
            {labels.cancelEmailChange}
          </idg-button>
        </div>
      </div>
    );
  }

  render(user: IdentityUserView, labels: ProfileLabels, locale: string | undefined) {
    if (this.load === "loading") return <idg-skeleton class="placeholder" lines={3} />;
    if (this.waiting !== null) return this.renderWaiting(this.waiting, user, labels, locale);
    const errors = this.feedback.fieldErrors;
    return (
      <form
        class="form"
        part="email"
        noValidate
        aria-labelledby="email-heading"
        onSubmit={this.handleSubmit}
        ref={(element) => {
          this.form = element;
          containInnerEvents(element);
        }}
      >
        {this.renderSummary(labels)}
        {this.load === "failed" ? (
          <idg-alert variant="warning" quiet>
            {labels.emailUnavailable}
          </idg-alert>
        ) : null}
        <p class="note" part="email-current">
          {filled(labels.emailCurrent, { email: user.email })}
        </p>
        <idg-field label={labels.newEmail} error={errors.newEmail} required>
          <idg-input
            name="newEmail"
            type="email"
            autocomplete="email"
            autocapitalize="none"
            spellcheck="false"
            required
            ref={(element) => (this.controls.newEmail = element)}
          />
        </idg-field>
        <idg-field label={labels.currentPassword} error={errors.emailPassword} required>
          <idg-input
            name="emailPassword"
            type="password"
            autocomplete="current-password"
            autocapitalize="none"
            spellcheck="false"
            required
            reveal
            revealLabel={labels.showPassword}
            ref={(element) => (this.controls.emailPassword = element)}
          />
        </idg-field>
        <p class="note" part="email-note">
          {labels.emailNote}
        </p>
        {this.renderDone()}
        <idg-button class="submit" type="submit" loading={this.pending}>
          {labels.requestEmailChange}
        </idg-button>
      </form>
    );
  }
}
