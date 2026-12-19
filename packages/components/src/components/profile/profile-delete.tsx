import { h } from "@stencil/core";
import { Attempts } from "../../identity/attempts";
import { SummaryView } from "../../identity/feedback-view";
import {
  clearControls,
  containInnerEvents,
  focusFirstInvalid,
  rawValue,
  type ValueControl,
} from "../../identity/form-controls";
import { FormFeedback } from "../../identity/form-feedback";
import { readIdentityError } from "../../identity/identity-error";
import type { ProfileLabels } from "./profile-labels";
import type { SectionHost } from "./profile-section";

const FIELD = "accountPassword";

/**
 * Deleting the account: what goes with it is said first, and the current password is asked for.
 * The password is read from its input when the form is sent and emptied after every attempt.
 */
export class DeleteSection {
  readonly feedback: FormFeedback;
  pending = false;

  private readonly attempts = new Attempts();
  private control: ValueControl | undefined;
  private focusInvalid = false;

  constructor(
    private readonly host: SectionHost,
    private readonly deleted: () => void,
  ) {
    this.feedback = new FormFeedback(host.changed);
  }

  reset(): void {
    this.attempts.cancel();
    this.pending = false;
    this.feedback.reset();
    clearControls([this.control]);
  }

  afterRender(): void {
    if (!this.focusInvalid) return;
    this.focusInvalid = false;
    focusFirstInvalid([[FIELD, this.control] as const], this.feedback.fieldErrors);
  }

  private handleSubmit = (event: Event): void => {
    event.preventDefault();
    void this.submit();
  };

  private async submit(): Promise<void> {
    const client = this.host.client();
    if (this.pending || client?.deleteAccount === undefined) return;
    const labels = this.host.labels();
    const password = rawValue(this.control);
    if (password === "") {
      this.feedback.markFields({ [FIELD]: labels.currentPasswordRequired });
      this.focusInvalid = true;
      return;
    }
    const attempt = this.attempts.start();
    this.pending = true;
    this.feedback.clear();
    try {
      await client.deleteAccount({ password });
      // The deletion signs the client out, which resets this section: the attempt is no longer
      // current, but the account is gone either way, so the page is told.
      clearControls([this.control]);
      this.deleted();
    } catch (error) {
      if (!this.attempts.isCurrent(attempt)) return;
      clearControls([this.control]);
      this.feedback.fail(readIdentityError(error), client, this.host.timers(), labels);
    } finally {
      if (this.attempts.isCurrent(attempt)) this.pending = false;
      this.host.changed();
    }
  }

  render(labels: ProfileLabels) {
    return (
      <form
        class="form"
        part="delete"
        noValidate
        aria-labelledby="delete-heading"
        onSubmit={this.handleSubmit}
        ref={containInnerEvents}
      >
        <SummaryView
          feedback={this.feedback}
          labels={labels}
          messages={{
            "invalid-credentials": labels.errorCurrentPassword,
            unauthorized: labels.errorUnauthorized,
            validation: labels.deleteRefused,
          }}
          retry
        />
        <p class="note" part="delete-statement">
          {labels.deleteStatement}
        </p>
        <idg-field label={labels.currentPassword} error={this.feedback.fieldErrors[FIELD]} required>
          <idg-input
            name={FIELD}
            type="password"
            autocomplete="current-password"
            autocapitalize="none"
            spellcheck="false"
            required
            reveal
            revealLabel={labels.showPassword}
            ref={(element) => (this.control = element)}
          />
        </idg-field>
        <idg-button class="submit" type="submit" variant="danger" loading={this.pending}>
          {labels.deleteAccount}
        </idg-button>
      </form>
    );
  }
}
