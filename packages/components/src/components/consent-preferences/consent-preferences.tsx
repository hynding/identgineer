import {
  Component,
  Element,
  Event,
  h,
  Method,
  Prop,
  State,
  Watch,
  type EventEmitter,
} from "@stencil/core";
import { announce, NO_ANNOUNCEMENT, type Announcement } from "../../consent/announcement";
import { AnnouncementView } from "../../consent/announcement-view";
import { attempt } from "../../consent/attempt";
import { ConsentBinding } from "../../consent/consent-binding";
import type {
  ConsentChangeDetail,
  ConsentClient,
  ConsentStatusView,
} from "../../consent/consent-types";
import { formatDecidedAt } from "../../consent/format-decided";
import { returnFocus } from "../../consent/focus-return";
import { languageOf } from "../../utils/language";
import { fillTemplate, mergeLabels } from "../../identity/labels";
import { deepActiveElement, focusInto, isWithin } from "../../utils/focus";
import { headingLevel } from "../../utils/heading-level";
import type { CheckedDetail } from "../../utils/event-details";
import {
  CONSENT_PREFERENCES_LABELS,
  type ConsentPreferencesLabels,
} from "./consent-preferences-labels";

const MIN_HEADING_LEVEL = 2;

type Failure = "save" | "erase";

/**
 * The visitor's choices about analytics, for the consent object it is given in `consent` (the
 * tracker's `tracker.consent`): "Necessary", plainly marked as always on and not tracked, and "Analytics", a switch
 * that shows the current state. Nothing changes until "Save preferences", which calls `grant()` or
 * `deny()`; "Withdraw consent and erase" calls `reset()` after a confirmation of its own. While a
 * browser privacy signal (Global Privacy Control or Do Not Track) is set, analytics are off and
 * the switch is disabled with the signal named, and saving can only record a denial.
 *
 * It follows changes made elsewhere (another tab, the banner). If the stored state changes under
 * an unsaved edit, the edit is dropped and a note says so. With `modal` it is drawn inside an
 * `idg-dialog` that `open()` and `close()` control; the dialog holds and restores focus.
 *
 * @part panel - The region that holds everything.
 * @part heading - The heading (not drawn when `modal`, where the dialog's own heading is).
 * @part categories - The list of the two rows.
 * @part necessary - The Necessary row.
 * @part analytics - The Analytics row.
 * @part signal - The note naming the privacy signal that holds analytics off.
 * @part decided - When the choice was made, if the consent object knows.
 * @part changed - The note that an unsaved edit was dropped.
 * @part error - The alert shown when saving or erasing failed.
 * @part actions - The buttons.
 * @part save - The "Save preferences" button.
 * @part erase - The "Withdraw consent and erase" button.
 * @part confirm - The question that precedes an erase, with its two buttons.
 * @part status - The out-of-sight live region that says what was saved or erased.
 * @a11yRole A `section` named by its heading (level 2 or deeper, from `heading-level`); with
 *   `modal` it is drawn inside an `idg-dialog` that names it. The analytics choice is an idg-switch
 *   in a list of two rows, the other being necessary storage, written as text. While a privacy
 *   signal (GPC or Do Not Track) holds analytics off, the switch is disabled and an info alert says
 *   why.
 * @a11yKeyboard Tab moves through the Analytics switch and the buttons; Space toggles the switch
 *   and Enter or Space presses a button. Without `modal`, `open()` moves focus to the heading. In a
 *   modal, the dialog holds focus, Escape closes it and drops an unsaved change, and Save or Erase
 *   closes it and returns focus to what opened it. Erase asks for a confirmation with its own two
 *   buttons: focus goes to the one that keeps the choice, and keeping it returns focus to Erase,
 *   in a modal as without one. A confirmed Erase returns focus to Erase when there is no modal; in a
 *   modal it closes the dialog, as Save does, and focus goes to what opened it (the opener passed to
 *   `open()`, else what had focus as it opened), or to the page's
 *   `main` landmark where that is no longer on the page (to the body where the page has no `main`).
 * @a11yName The switch is named "Analytics" and described by its explanation, and by the privacy
 *   signal's note when one holds it off. Necessary storage is written as text, never as a control.
 *   A polite live region says what was saved or erased.
 * @a11yAuthor Give it the tracker's `consent` object and translate `labels`. Open it with `open()`
 *   when `modal`. Keep its heading level in step with the page.
 */
@Component({
  tag: "idg-consent-preferences",
  styleUrls: [
    "../../styles/focus-ring.css",
    "../../styles/visually-hidden.css",
    "../../styles/narrow-container.css",
    "consent-preferences.css",
  ],
  shadow: true,
})
export class IdgConsentPreferences {
  @Element() host!: HTMLElement;

  /** The tracker's consent object, `tracker.consent` (a JavaScript property). */
  @Prop() consent?: ConsentClient;

  /** The text, merged over the English defaults. Assign a new object to change it. */
  @Prop() labels?: Partial<ConsentPreferencesLabels>;

  /** Draws the panel inside an `idg-dialog`, opened with `open()` and closed with `close()`. */
  @Prop({ reflect: true }) modal = false;

  /** The level of the heading, 2 to 6, to fit the page's outline. */
  @Prop({ attribute: "heading-level" }) headingLevel = MIN_HEADING_LEVEL;

  /**
   * Fires when the user saves or erases here, with the state that is now stored. A change made
   * elsewhere (another tab, the banner) is not announced by it: subscribe with `consent.onChange`.
   */
  @Event() idgConsentChange!: EventEmitter<ConsentChangeDetail>;

  @State() private status?: ConsentStatusView;
  /** The Analytics switch as the user has set it, saved or not. */
  @State() private draft = false;
  @State() private decidedAt: number | null = null;
  /** Counts the actions, so that each one is followed by a render that ends it. */
  @State() private acted = 0;
  @State() private unavailable = false;
  @State() private changedElsewhere = false;
  @State() private confirming = false;
  @State() private failure?: Failure;
  @State() private isOpen = false;
  @State() private announcement: Announcement = NO_ANNOUNCEMENT;

  private reported?: ConsentStatusView["state"];
  /** Set while this panel's own save or erase runs, so its change is not "elsewhere". */
  private acting = false;
  private focusNext?: "confirm-no" | "erase";
  /** True from a save or erase until the render that follows it: a repeated press is ignored. */
  private busy = false;
  /** What had focus when the dialog was opened, for the dialog to give it back to. */
  private opener?: HTMLElement;
  private returnAfterClose = false;
  private analyticsSwitch?: HTMLIdgSwitchElement;
  private dialog?: HTMLIdgDialogElement;
  private readonly binding = new ConsentBinding(
    (status) => {
      this.take(status);
    },
    () => {
      this.unavailable = true;
    },
  );

  connectedCallback(): void {
    this.bind();
  }

  disconnectedCallback(): void {
    this.binding.unbind();
  }

  @Watch("consent")
  consentChanged(): void {
    if (!this.host.isConnected) return;
    this.bind();
  }

  /**
   * Opens the dialog when `modal`; otherwise moves focus to the panel's heading. Without a consent
   * object there is nothing to choose, so it does nothing and says `false`.
   *
   * @param opener - The element that opened the dialog, which focus goes back to when it closes;
   *   by default what has focus as it opens. A browser that does not focus a button it clicks
   *   (Safari) leaves focus on the page's body, which is no place to give it back to.
   */
  @Method()
  async open(opener?: HTMLElement): Promise<boolean> {
    if (this.binding.current() === undefined) return false;
    if (this.modal) {
      const active = deepActiveElement(this.host.ownerDocument);
      this.opener = opener ?? (active instanceof HTMLElement ? active : undefined);
      // The dialog is opened by its method, so that it gives focus back to the same opener when it
      // closes itself (Escape, its close button); `isOpen` then finds it open already.
      await this.dialog?.showModal(this.opener);
      this.isOpen = true;
    } else {
      const heading = this.host.shadowRoot?.querySelector<HTMLElement>(".heading");
      heading?.focus();
      if (typeof heading?.scrollIntoView === "function")
        heading.scrollIntoView({ block: "nearest" });
    }
    return true;
  }

  /** Closes the dialog when `modal`, dropping an unsaved edit; does nothing otherwise. */
  @Method()
  async close(): Promise<void> {
    if (this.modal) await this.closeDialog();
  }

  private bind(): void {
    this.reported = undefined;
    this.status = undefined;
    this.unavailable = false;
    this.failure = undefined;
    this.changedElsewhere = false;
    this.confirming = false;
    this.draft = false;
    this.announcement = NO_ANNOUNCEMENT;
    this.binding.bind(undefined);
    this.binding.bind(this.consent);
  }

  private isDirty(): boolean {
    return this.draft !== (this.reported === "granted");
  }

  private take(status: ConsentStatusView): void {
    const previous = this.reported;
    const stored = status.state === "granted";
    const lost = previous !== undefined && previous !== status.state && this.isDirty();
    this.status = status;
    this.unavailable = false;
    this.reported = status.state;
    this.decidedAt = status.decidedAt;
    if (this.acting) {
      // This panel's own action: its outcome is settled when the action ends.
    } else if (previous === undefined || previous !== status.state) {
      this.changedElsewhere = lost && this.draft !== stored;
      this.draft = stored;
      this.dismissConfirmation(previous !== undefined);
    } else if (status.reason !== undefined) {
      this.draft = false;
    }
  }

  // The question goes away when the choice it is about has changed under it. Focus that was on one
  // of its buttons goes to the button that asked it, and the live region says what happened.
  private dismissConfirmation(announceIt: boolean): void {
    if (!this.confirming) return;
    this.confirming = false;
    if (!announceIt) return;
    const active = deepActiveElement(this.host.ownerDocument);
    const confirm = this.host.shadowRoot?.querySelector(".confirm");
    if (confirm && isWithin(active, confirm)) this.focusNext = "erase";
    const labels = mergeLabels(CONSENT_PREFERENCES_LABELS, this.labels);
    this.announcement = announce(this.announcement, labels.eraseDismissed);
  }

  private handleSwitch = (event: CustomEvent<CheckedDetail>): void => {
    event.stopPropagation();
    // A switch that is disabled for a signal cannot be turned on, however it was asked.
    if (this.status?.reason !== undefined) return;
    this.draft = event.detail.checked;
    this.changedElsewhere = false;
  };

  private save = (): void => {
    const consent = this.binding.current();
    if (consent === undefined || this.busy) return;
    this.begin();
    this.failure = undefined;
    this.changedElsewhere = false;
    const grant = this.draft && this.status?.reason === undefined;
    const stored = this.act(() => (grant ? consent.grant() : consent.deny()));
    if (!stored) {
      this.failure = "save";
      return;
    }
    const labels = mergeLabels(CONSENT_PREFERENCES_LABELS, this.labels);
    const on = this.reported === "granted";
    this.idgConsentChange.emit({ state: this.reported ?? "unknown" });
    this.draft = on;
    this.announcement = announce(this.announcement, on ? labels.savedOn : labels.savedOff);
    this.closeAfterAction();
  };

  private begin(): void {
    this.busy = true;
    this.acted += 1;
  }

  // Closes the dialog of an action that succeeded, and has focus put back once it has closed.
  private closeAfterAction(): void {
    this.returnAfterClose = this.isOpen;
    void this.closeDialog();
  }

  // `open()` opens the dialog through its method, at once, and this panel draws it open a frame
  // later. Closed in between, the panel's render would find `open` false before and after, and leave
  // the dialog open, so it is closed through its method too.
  private async closeDialog(): Promise<void> {
    this.isOpen = false;
    await this.dialog?.close();
  }

  private askToErase = (): void => {
    this.failure = undefined;
    this.confirming = true;
    this.focusNext = "confirm-no";
  };

  private keep = (): void => {
    this.confirming = false;
    this.focusNext = "erase";
  };

  private erase = (): void => {
    const consent = this.binding.current();
    if (consent === undefined || this.busy || !this.confirming) return;
    this.begin();
    this.confirming = false;
    const reset = this.act(() => consent.reset());
    if (!reset) {
      this.failure = "erase";
      this.focusNext = "erase";
      return;
    }
    const labels = mergeLabels(CONSENT_PREFERENCES_LABELS, this.labels);
    this.draft = false;
    this.changedElsewhere = false;
    this.idgConsentChange.emit({ state: this.reported ?? "unknown" });
    this.announcement = announce(this.announcement, labels.erased);
    this.closeAfterAction();
    this.focusNext = "erase";
  };

  /** Runs an action on the consent object, read afresh after it; a throw is a failure. */
  private act(action: () => boolean): boolean {
    this.acting = true;
    const stored = attempt(action);
    this.binding.refresh();
    this.acting = false;
    return stored;
  }

  private dialogClosed = (): void => {
    const dropped = this.isDirty();
    this.isOpen = false;
    if (this.returnAfterClose) {
      this.returnAfterClose = false;
      returnFocus(this.opener, this.host.ownerDocument);
    }
    if (dropped) {
      const labels = mergeLabels(CONSENT_PREFERENCES_LABELS, this.labels);
      this.announcement = announce(this.announcement, labels.discarded);
    }
    this.draft = this.reported === "granted";
    this.confirming = false;
    this.failure = undefined;
    this.changedElsewhere = false;
  };

  componentDidRender(): void {
    this.busy = false;
    this.syncSwitch();
    const target = this.focusNext;
    if (target === undefined) return;
    this.focusNext = undefined;
    const element = this.host.shadowRoot?.querySelector<HTMLIdgButtonElement>(
      `idg-button.${target}`,
    );
    if (element) void this.focusWhenDrawn(element);
  }

  // A button the render has just added has no control to take focus until it has drawn itself, which
  // in a modal is later than this render ends. One that is not defined (a page that has not
  // registered idg-button) has nothing to wait for.
  private async focusWhenDrawn(element: HTMLIdgButtonElement): Promise<void> {
    if (typeof (element as Partial<HTMLIdgButtonElement>).componentOnReady === "function") {
      await element.componentOnReady();
    }
    focusInto(element);
  }

  // The switch has a state of its own that the user changes. When the draft is reset before the
  // render that would show the user's change (a change in another tab, a moment after a click),
  // the render finds nothing to patch, so the switch is set to what is shown after every render.
  private syncSwitch(): void {
    const element = this.analyticsSwitch;
    const shown = this.status?.reason === undefined && this.draft;
    if (element && element.checked !== shown) element.checked = shown;
  }

  private renderCategories(labels: ConsentPreferencesLabels, reason: ConsentStatusView["reason"]) {
    const signalText = reason === "gpc" ? labels.signalGpc : labels.signalDnt;
    const analyticsDescription =
      reason === undefined
        ? labels.analyticsDescription
        : `${labels.analyticsDescription} ${signalText}`;
    return (
      <ul class="categories" part="categories">
        <li class="category" part="necessary">
          <p class="necessary-row">
            <span class="necessary-title">{labels.necessaryTitle}</span>
            <span class="necessary-state">{labels.necessaryState}</span>
          </p>
          <p class="description necessary-description">{labels.necessaryDescription}</p>
        </li>
        <li class="category" part="analytics">
          <idg-switch
            class="analytics"
            ref={(element) => (this.analyticsSwitch = element)}
            checked={reason === undefined && this.draft}
            disabled={reason !== undefined}
            accessibleDescription={analyticsDescription}
            onIdgChange={this.handleSwitch}
          >
            {labels.analyticsTitle}
          </idg-switch>
          <p class="description analytics-description">{labels.analyticsDescription}</p>
          {reason === undefined ? null : (
            <idg-alert class="signal" part="signal" variant="info">
              {signalText}
            </idg-alert>
          )}
        </li>
      </ul>
    );
  }

  private renderBody(labels: ConsentPreferencesLabels) {
    const reason = this.status?.reason;
    const decided = formatDecidedAt(this.decidedAt, languageOf(this.host));
    return [
      <p class="intro">{labels.intro}</p>,
      this.renderCategories(labels, reason),
      decided === undefined ? null : (
        <p class="decided" part="decided">
          {fillTemplate(labels.decided, { time: decided })}
        </p>
      ),
      this.changedElsewhere ? (
        <idg-alert class="changed" part="changed" variant="info">
          {labels.changedElsewhere}
        </idg-alert>
      ) : null,
      this.failure === undefined ? null : (
        <idg-alert class="error" part="error" variant="danger">
          {this.failure === "save" ? labels.saveError : labels.eraseError}
        </idg-alert>
      ),
      <div class="actions" part="actions">
        <idg-button class="save" part="save" variant="primary" onClick={this.save}>
          {labels.save}
        </idg-button>
        <idg-button class="erase" part="erase" variant="secondary" onClick={this.askToErase}>
          {labels.erase}
        </idg-button>
      </div>,
      this.confirming ? (
        <div class="confirm" part="confirm">
          <p class="confirm-question">{labels.eraseQuestion}</p>
          <div class="actions">
            <idg-button class="confirm-no" variant="secondary" onClick={this.keep}>
              {labels.eraseCancel}
            </idg-button>
            <idg-button class="confirm-yes" variant="danger" onClick={this.erase}>
              {labels.eraseConfirm}
            </idg-button>
          </div>
        </div>
      ) : null,
    ];
  }

  private renderPanel(labels: ConsentPreferencesLabels) {
    if (this.modal) {
      return (
        <idg-dialog
          ref={(element) => (this.dialog = element)}
          heading={labels.title}
          closeLabel={labels.close}
          open={this.isOpen}
          onIdgClose={this.dialogClosed}
        >
          <div class="panel narrow-container" part="panel">
            {this.renderBody(labels)}
          </div>
        </idg-dialog>
      );
    }
    const Heading = `h${String(Math.max(MIN_HEADING_LEVEL, headingLevel(this.headingLevel, MIN_HEADING_LEVEL)))}`;
    return (
      <section class="panel narrow-container" part="panel" aria-labelledby="heading">
        <Heading class="heading focusable" part="heading" id="heading" tabindex="-1">
          {labels.title}
        </Heading>
        {this.renderBody(labels)}
      </section>
    );
  }

  render() {
    // Without a consent object there is nothing to choose, so nothing is drawn at all.
    if (this.binding.current() === undefined) return null;
    const labels = mergeLabels(CONSENT_PREFERENCES_LABELS, this.labels);
    if (this.unavailable) {
      return (
        <idg-alert class="error" part="error" variant="danger">
          {labels.unavailable}
        </idg-alert>
      );
    }
    return [this.renderPanel(labels), <AnnouncementView announcement={this.announcement} />];
  }
}
