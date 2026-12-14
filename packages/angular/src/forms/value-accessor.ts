import { Directive, forwardRef } from "@angular/core";
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from "@angular/forms";
import { CONTROL_SELECTOR } from "./generated/models.ts";

@Directive({
  selector: CONTROL_SELECTOR,
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => IdgValueAccessor), multi: true },
  ],
})
export class IdgValueAccessor implements ControlValueAccessor {
  writeValue(value: unknown): void {
    void value;
  }
  registerOnChange(): void {
    return undefined;
  }
  registerOnTouched(): void {
    return undefined;
  }
}
