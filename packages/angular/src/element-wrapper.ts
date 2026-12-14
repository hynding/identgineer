import { ElementRef, inject, InjectionToken, type SimpleChanges } from "@angular/core";

export type BooleanInput<Value> = Value | "";
export type ElementEvent<Own, Handler extends keyof Own> =
  NonNullable<Own[Handler]> extends (event: infer Event) => unknown ? Event : never;

export interface WrapperDefinition {
  readonly define: () => void;
  readonly booleanProperties?: readonly string[];
  readonly attributes?: readonly string[];
}

export interface WrappedElement {
  readonly element: Element;
}

export const ELEMENT_WRAPPER = new InjectionToken<WrappedElement>("ELEMENT_WRAPPER");

export class ElementWrapper<Target extends object> {
  readonly element: Target = inject<ElementRef<Target>>(ElementRef).nativeElement;

  constructor(definition: WrapperDefinition) {
    void definition;
  }

  write(changes: SimpleChanges): void {
    void changes;
  }
}
