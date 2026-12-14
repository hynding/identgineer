import { DestroyRef, Directive, forwardRef, inject } from "@angular/core";
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from "@angular/forms";
import { ELEMENT_WRAPPER } from "@identgineer/angular/element-wrapper";
import type { ControlModel } from "./control-model";
import { CONTROL_MODELS, CONTROL_SELECTOR } from "./generated/models";

function modelOf(tag: string): ControlModel {
  const model = CONTROL_MODELS[tag];
  if (model === undefined) throw new Error(`<${tag}> has no model for @angular/forms`);
  return model;
}

/**
 * The value accessor of the eight elements that have a model, for `ngModel`, `formControl` and
 * `formControlName`. It writes the model to the property the element's model is (`value`, or
 * `checked`), and takes what the element reports in the event that pairs with it, from the element
 * itself and not from one inside it whose event bubbles up. A control is touched when the focus
 * leaves the element, and a disabled control sets the element's `disabled`. It finds the element
 * through the element's own directive, which must be imported too: that directive defines it.
 */
@Directive({
  selector: CONTROL_SELECTOR,
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => IdgValueAccessor), multi: true },
  ],
})
export class IdgValueAccessor implements ControlValueAccessor {
  readonly #element = inject(ELEMENT_WRAPPER, { self: true }).element;
  readonly #model = modelOf(this.#element.localName);
  #onChange: (value: unknown) => void = () => undefined;
  #onTouched: () => void = () => undefined;

  constructor() {
    const element = this.#element;
    const { property, event } = this.#model;
    const changed = (received: Event): void => {
      if (received.target !== element) return;
      this.#onChange((received as CustomEvent<Readonly<Record<string, unknown>>>).detail[property]);
    };
    const left = (received: Event): void => {
      const next = (received as FocusEvent).relatedTarget;
      if (next instanceof Node && element.contains(next)) return;
      this.#onTouched();
    };
    element.addEventListener(event, changed);
    element.addEventListener("focusout", left);
    inject(DestroyRef).onDestroy(() => {
      element.removeEventListener(event, changed);
      element.removeEventListener("focusout", left);
    });
  }

  writeValue(value: unknown): void {
    const { property } = this.#model;
    // A form that is reset writes null: the empty text, or unchecked.
    const empty = property === "checked" ? false : "";
    (this.#element as unknown as Record<string, unknown>)[property] = value ?? empty;
  }

  registerOnChange(handler: (value: unknown) => void): void {
    this.#onChange = handler;
  }

  registerOnTouched(handler: () => void): void {
    this.#onTouched = handler;
  }

  setDisabledState(disabled: boolean): void {
    if (this.#model.disables)
      (this.#element as unknown as { disabled: boolean }).disabled = disabled;
  }
}
