import {
  AttachInternals,
  Component,
  Element,
  Event,
  h,
  Method,
  Prop,
  State,
  type EventEmitter,
} from "@stencil/core";
import type { CheckedDetail } from "../../utils/event-details";
import { validityFlags } from "../../utils/controls-copies";

/**
 * An on and off switch with its label, form associated: it takes part in `FormData`,
 * `form.reset()` and validation like a native checkbox, and is read as a switch.
 *
 * @slot - The label. It also names the switch.
 * @part control - The native input, given the switch role.
 * @part label - The text beside the box.
 * @a11yRole A native checkbox input given `role="switch"`, in a `label`, so it is read as on or
 *   off. It is form associated and takes part in validation.
 * @a11yKeyboard Tab focuses it and Space toggles it, as a native checkbox does.
 * @a11yName Named by the default slot's text, or by `accessible-label` when given (idg-field sets
 *   it); `accessible-description` and an invalid state (`aria-invalid` with a warning icon) are
 *   exposed.
 * @a11yAuthor Give it a label that names the setting, not the state: the switch itself says on or
 *   off. Write the label so it still makes sense turned on.
 */
@Component({
  tag: "idg-switch",
  styleUrls: ["../../styles/choice-control.css", "../../styles/visually-hidden.css", "switch.css"],
  shadow: { delegatesFocus: true },
  formAssociated: true,
})
export class IdgSwitch {
  @AttachInternals() internals!: ElementInternals;
  @Element() host!: HTMLElement;

  @Prop({ reflect: true }) name?: string;

  /** What is submitted while checked. */
  @Prop() value = "on";

  @Prop({ mutable: true, reflect: true }) checked = false;

  @Prop({ reflect: true }) required = false;
  @Prop({ reflect: true }) disabled = false;

  /** Set by idg-field, or by you: replaces the slotted text as the accessible name. */
  @Prop() accessibleLabel?: string;

  /** Set by idg-field: the hint and error text, as the control's accessible description. */
  @Prop() accessibleDescription?: string;

  /** Marks the choice as wrong. */
  @Prop({ reflect: true }) invalid = false;

  /** Fires when the user flips the switch. */
  @Event() idgChange!: EventEmitter<CheckedDetail>;

  @State() private formDisabled = false;

  private initialChecked = false;
  private native?: HTMLInputElement;

  componentWillLoad(): void {
    this.initialChecked = this.checked;
  }

  componentDidRender(): void {
    this.syncForm();
  }

  /** Focuses the native input. */
  @Method()
  setFocus(): Promise<void> {
    this.native?.focus();
    return Promise.resolve();
  }

  /** Whether the choice satisfies its constraints. */
  @Method()
  checkValidity(): Promise<boolean> {
    return Promise.resolve(this.internals.checkValidity());
  }

  /** Whether the choice is valid, showing the browser's message when it is not. */
  @Method()
  reportValidity(): Promise<boolean> {
    return Promise.resolve(this.internals.reportValidity());
  }

  formResetCallback(): void {
    this.checked = this.initialChecked;
  }

  formDisabledCallback(disabled: boolean): void {
    this.formDisabled = disabled;
  }

  formStateRestoreCallback(state: string | File | FormData | null): void {
    this.checked = typeof state === "string";
  }

  private syncForm(): void {
    this.internals.setFormValue(this.checked ? this.value : null);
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

  private handleChange = (event: globalThis.Event): void => {
    this.checked = (event.target as HTMLInputElement).checked;
    this.syncForm();
    this.idgChange.emit({ checked: this.checked, value: this.value });
  };

  render() {
    const description = this.accessibleDescription;
    const disabled = this.disabled || this.formDisabled;

    return [
      <label class={{ choice: true, invalid: this.invalid, disabled }}>
        <input
          class="native"
          part="control"
          type="checkbox"
          role="switch"
          ref={(element) => (this.native = element)}
          name={this.name}
          checked={this.checked}
          required={this.required}
          disabled={disabled}
          aria-label={this.accessibleLabel}
          aria-describedby={description ? "description" : undefined}
          aria-invalid={this.invalid ? "true" : undefined}
          onChange={this.handleChange}
        />
        <span class="text" part="label">
          <slot />
        </span>
        {this.invalid ? <idg-icon class="invalid-mark" name="warning" aria-hidden="true" /> : null}
      </label>,
      // Outside the label, whose text names the control: inside it the description would be part of
      // the name as well, and be read twice.
      description ? (
        <span id="description" class="visually-hidden">
          {description}
        </span>
      ) : null,
    ];
  }
}
