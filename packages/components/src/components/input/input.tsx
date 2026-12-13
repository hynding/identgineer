import {
  AttachInternals,
  Component,
  Element,
  Event,
  h,
  Listen,
  Method,
  Prop,
  State,
  Watch,
  type EventEmitter,
} from "@stencil/core";
import { oneOf } from "../../utils/choice";
import { asksForImplicitSubmission, submitImplicitly } from "../../utils/implicit-submission";
import type { ValueDetail } from "../../utils/event-details";
import { validityFlags } from "../../utils/validity";
import { INPUT_SIZES, INPUT_TYPES, type InputSize, type InputType } from "./input-options";

/**
 * A form-associated text field. Enter submits its form as a native input does (see the README):
 * a capture-phase `stopPropagation()` of the keypress at `window` or `document` prevents it, and
 * with an `idg-button` as the default button `SubmitEvent.submitter` is `null`.
 *
 * @slot start - Content inside the box before the text, such as an icon.
 * @slot end - Content inside the box after the text.
 * @part box - The box around the native input and its slots, which draws the control's edge.
 * @part control - The native input.
 * @a11yRole A native `input` of the given `type`, in a box; the invalid state is `aria-invalid`
 *   with a warning icon. Enter submits its form as a native input does.
 * @a11yKeyboard As a native input: Tab focuses it and typing edits it. Enter submits its form, when
 *   it has one, as a native input does, unless a listener cancels the keypress. With `reveal` on a
 *   password field there is a toggle button (`aria-pressed`, disabled with the field) in the tab
 *   order that Enter or Space presses; a shown password is hidden again when the form is submitted.
 * @a11yName Named by `accessible-label` (idg-field sets it) and described by
 *   `accessible-description`. The reveal button is named by `reveal-label` ("Show password").
 * @a11yAuthor Give it a label, usually by putting it in an idg-field. Set `autocomplete` and the
 *   right `type`. Translate `reveal-label`. Do not rely on `placeholder` as the label.
 */
@Component({
  tag: "idg-input",
  styleUrls: ["../../styles/text-control.css", "../../styles/visually-hidden.css", "input.css"],
  shadow: { delegatesFocus: true },
  formAssociated: true,
})
export class IdgInput {
  @AttachInternals() internals!: ElementInternals;
  @Element() host!: HTMLElement;

  /** What kind of text the control takes. Unknown values fall back to `text`. */
  @Prop({ reflect: true }) type: InputType = "text";

  /** The name the value is submitted under. */
  @Prop({ reflect: true }) name?: string;

  /** The current value. Reset restores the value the element started with. */
  @Prop({ mutable: true }) value = "";

  @Prop() placeholder?: string;
  @Prop({ reflect: true }) required = false;
  @Prop({ reflect: true }) disabled = false;
  @Prop({ reflect: true }) readonly = false;
  @Prop() minlength?: number;
  @Prop() maxlength?: number;
  @Prop() min?: string;
  @Prop() max?: string;
  @Prop() step?: string;
  @Prop() pattern?: string;
  @Prop() autocomplete?: string;
  @Prop() inputmode?: string;
  @Prop() enterkeyhint?: string;
  // A boolean, as HTMLElement.spellcheck is, since the element's own interface extends both and a
  // property cannot have two types there. Unset stays unset (no attribute on the native input): the
  // initializer only gives the property the type, and the attribute "false" still reads as false.
  @Prop() spellcheck: boolean = undefined as never;
  // A string that is empty when not set, not optional: an optional one cannot be the type of
  // HTMLElement.autocapitalize, which the element's own interface also extends.
  @Prop() autocapitalize = "";

  /** Control size. Never smaller than the design's minimum target size. */
  @Prop({ reflect: true }) size: InputSize = "md";

  /** Adds a button that shows a password as text. Only for `type="password"`. */
  @Prop() reveal = false;

  /** The name of the reveal button. */
  @Prop() revealLabel = "Show password";

  /** Set by idg-field: the control's accessible name. */
  @Prop() accessibleLabel?: string;

  /** Set by idg-field: the hint and error text, as the control's accessible description. */
  @Prop() accessibleDescription?: string;

  /** Set by idg-field, or by you: marks the value as wrong. */
  @Prop({ reflect: true }) invalid = false;

  /** Fires on every edit. */
  @Event() idgInput!: EventEmitter<ValueDetail>;

  /** Fires when the user commits a value, such as on blur or Enter. */
  @Event() idgChange!: EventEmitter<ValueDetail>;

  @State() private revealed = false;
  @State() private formDisabled = false;

  private initialValue = "";
  private native?: HTMLInputElement;
  private watchedForm: HTMLFormElement | null = null;

  componentWillLoad(): void {
    this.initialValue = this.value;
  }

  connectedCallback(): void {
    this.watchForm(this.internals.form);
  }

  disconnectedCallback(): void {
    this.watchForm(null);
  }

  formAssociatedCallback(form: HTMLFormElement | null): void {
    this.watchForm(form);
  }

  // A value set from outside, such as a form clearing its password, hides a shown password: the
  // user typed none of what is there now.
  @Watch("value")
  valueChanged(value: string): void {
    if (this.native && this.native.value !== value) this.hidePassword();
  }

  componentDidRender(): void {
    // A value set back from outside to the one last drawn leaves the drawing as it is, so the
    // native control would go on showing what the user typed; it is set here to the value held.
    if (this.native && this.native.value !== this.value) this.native.value = this.value;
    this.syncForm();
  }

  /** Focuses the native input. */
  @Method()
  setFocus(): Promise<void> {
    this.native?.focus();
    return Promise.resolve();
  }

  /** Selects the text of the native input, for a value that is meant to be copied. */
  @Method()
  selectText(): Promise<void> {
    this.native?.select();
    return Promise.resolve();
  }

  /** Whether the value satisfies its constraints. Fires no UI. */
  @Method()
  checkValidity(): Promise<boolean> {
    return Promise.resolve(this.internals.checkValidity());
  }

  /** Whether the value is valid, showing the browser's message when it is not. */
  @Method()
  reportValidity(): Promise<boolean> {
    return Promise.resolve(this.internals.reportValidity());
  }

  formResetCallback(): void {
    this.hidePassword();
    this.value = this.initialValue;
  }

  formDisabledCallback(disabled: boolean): void {
    this.formDisabled = disabled;
  }

  formStateRestoreCallback(state: string | File | FormData | null): void {
    if (typeof state === "string") this.value = state;
  }

  // Also called from the event handlers, not only after a render, so a form submitted in the same
  // frame as the keystroke already has the new value.
  // The native input sits in a shadow root, so it takes no part in the form itself: the host
  // submits the value and carries the validity, which is read back from the native input so the
  // rules and the messages are the browser's own.
  private syncForm(): void {
    this.internals.setFormValue(this.value);
    const native = this.native;
    if (!native) return;
    // A disabled or read-only control is not validated, and its native validity can still say
    // missing or mismatched with no message, which setValidity refuses.
    if ("willValidate" in native && !native.willValidate) {
      this.internals.setValidity({});
      return;
    }
    this.internals.setValidity(validityFlags(native.validity), native.validationMessage, native);
  }

  private handleInput = (event: globalThis.Event): void => {
    this.value = (event.target as HTMLInputElement).value;
    this.syncForm();
    this.idgInput.emit({ value: this.value });
  };

  private handleChange = (event: globalThis.Event): void => {
    this.value = (event.target as HTMLInputElement).value;
    this.syncForm();
    this.idgChange.emit({ value: this.value });
  };

  // The native input has no form owner across the shadow boundary, so the browser's implicit
  // submission never happens: it is done here instead, on the keypress, as the browser does it. A
  // keydown cancelled anywhere has no keypress, and the decision waits until the keypress has
  // reached every listener on its path, so a listener further out (a combobox that takes Enter for
  // itself) can cancel either. See `asksForImplicitSubmission` for which keypresses count.
  @Listen("keypress")
  handleKeypress(event: KeyboardEvent): void {
    if (!asksForImplicitSubmission(event)) return;
    if (event.composedPath()[0] !== this.native) return;
    const form = this.internals.form;
    if (!form) return;
    setTimeout(() => {
      if (!event.defaultPrevented && this.internals.form === form) submitImplicitly(form);
    });
  }

  // A shown password is hidden again when its form is sent, before any listener reads the form,
  // so it is never left on screen as text after a submit, whatever the outcome.
  private watchForm(form: HTMLFormElement | null): void {
    if (form === this.watchedForm) return;
    this.watchedForm?.removeEventListener("submit", this.hidePassword, true);
    this.watchedForm = form;
    form?.addEventListener("submit", this.hidePassword, true);
  }

  // At once, not at the next render, so the type is right while the submit event still runs.
  private hidePassword = (): void => {
    if (!this.revealed) return;
    this.revealed = false;
    if (this.native) this.native.type = oneOf(INPUT_TYPES, this.type, "text");
  };

  private toggleReveal = (): void => {
    this.revealed = !this.revealed;
  };

  render() {
    const type = oneOf(INPUT_TYPES, this.type, "text");
    const size = oneOf(INPUT_SIZES, this.size, "md");
    // Unset is undefined at run time though the property is typed as HTMLElement types it.
    const spellcheck = this.spellcheck as boolean | undefined;
    const showReveal = this.reveal && type === "password";
    const description = this.accessibleDescription;
    const disabled = this.disabled || this.formDisabled;

    return (
      <div
        part="box"
        class={{
          box: true,
          [`size-${size}`]: true,
          invalid: this.invalid,
          readonly: this.readonly,
          disabled,
        }}
      >
        <slot name="start" />
        <input
          class="native"
          part="control"
          ref={(element) => (this.native = element)}
          type={showReveal && this.revealed ? "text" : type}
          name={this.name}
          value={this.value}
          placeholder={this.placeholder}
          required={this.required}
          disabled={disabled}
          readOnly={this.readonly}
          minLength={this.minlength}
          maxLength={this.maxlength}
          min={this.min}
          max={this.max}
          step={this.step}
          pattern={this.pattern}
          autocomplete={this.autocomplete}
          inputMode={this.inputmode}
          enterKeyHint={this.enterkeyhint}
          // As an attribute: the renderer would set the boolean property, and "false" would be true.
          {...{
            "attr:spellcheck": spellcheck === undefined ? undefined : String(spellcheck),
          }}
          autocapitalize={this.autocapitalize === "" ? undefined : this.autocapitalize}
          aria-label={this.accessibleLabel}
          aria-describedby={description ? "description" : undefined}
          aria-invalid={this.invalid ? "true" : undefined}
          onInput={this.handleInput}
          onChange={this.handleChange}
        />
        {this.invalid ? <idg-icon class="invalid-mark" name="warning" aria-hidden="true" /> : null}
        {showReveal ? (
          <button
            class="reveal"
            type="button"
            aria-pressed={this.revealed ? "true" : "false"}
            aria-label={this.revealLabel}
            disabled={disabled}
            onClick={this.toggleReveal}
          >
            <idg-icon name={this.revealed ? "eye-off" : "eye"} />
          </button>
        ) : null}
        <slot name="end" />
        {description ? (
          <span id="description" class="visually-hidden">
            {description}
          </span>
        ) : null}
      </div>
    );
  }
}
