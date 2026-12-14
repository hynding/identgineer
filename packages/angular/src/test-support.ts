// What the tests of the directives share: a stand-in for a Stencil element, whose properties are
// accessors of the prototype as Stencil's are, and a directive for it made as the generated ones are.
import "@angular/compiler";
import { Directive, output, type OnChanges, type SimpleChanges } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { ELEMENT_WRAPPER, ElementWrapper, type BooleanInput } from "./element-wrapper.ts";

export interface FakeElement extends Omit<HTMLElement, "spellcheck"> {
  label?: string;
  disabled?: boolean;
  spellcheck?: string;
  items?: readonly string[];
  size?: string;
  value?: string;
  checked?: boolean;
}

/** Each write to a property of a fake element, in order: `label=Name`. */
export const writes: string[] = [];
/** Whether each write ran in Angular's zone, in order. */
export const writesInZone: boolean[] = [];

export const FAKE_TAG = "idg-fake";
export const FAKE_PROPERTIES = [
  "label",
  "disabled",
  "spellcheck",
  "items",
  "size",
  "value",
  "checked",
] as const;
const DEFAULTS: Readonly<Record<string, unknown>> = {
  disabled: false,
  size: "md",
  value: "",
  checked: false,
};

let defined = 0;
/** How many times the directive asked for the element to be defined. */
export function definitions(): number {
  return defined;
}

/** Registers the fake element, as `defineCustomElement` of a component does, once. */
export function defineFake(): void {
  defined += 1;
  if (customElements.get(FAKE_TAG) !== undefined) return;
  const store = new WeakMap<object, Record<string, unknown>>();
  class Fake extends HTMLElement {}
  for (const name of FAKE_PROPERTIES) {
    Object.defineProperty(Fake.prototype, name, {
      get(this: object) {
        const own = store.get(this) ?? {};
        return name in own ? own[name] : DEFAULTS[name];
      },
      set(this: object, value: unknown) {
        writes.push(`${name}=${String(value)}`);
        writesInZone.push(Reflect.get(globalThis, "Zone") !== undefined && isInZone());
        store.set(this, { ...store.get(this), [name]: value });
      },
    });
  }
  // As on a form-associated element, `form` reads the form the element is in and cannot be set.
  Object.defineProperty(Fake.prototype, "form", { get: () => null });
  customElements.define(FAKE_TAG, Fake);
}

function isInZone(): boolean {
  const zone = (Reflect.get(globalThis, "Zone") as { current: { name: string } } | undefined)
    ?.current;
  return zone?.name === "angular";
}

interface FakeOwn {
  label?: string;
  disabled?: boolean;
  spellcheck?: string;
  items?: readonly string[];
  size?: string;
  value?: string;
  checked?: boolean;
  form?: string;
}

/** A directive for the fake element, as the generator writes one for an element with a model. */
@Directive({
  selector: "idg-fake",
  inputs: ["label", "disabled", "spellcheck", "items", "size", "value", "checked", "form"],
  providers: [{ provide: ELEMENT_WRAPPER, useExisting: FakeDirective }],
})
export class FakeDirective implements OnChanges {
  readonly #wrapper = new ElementWrapper<FakeElement>({
    define: defineFake,
    booleanProperties: ["disabled", "checked"],
    attributes: ["form"],
  });
  readonly element: FakeElement = this.#wrapper.element;
  readonly idgChange = output<CustomEvent<{ value: string }>>();
  declare label: FakeOwn["label"];
  declare disabled: BooleanInput<FakeOwn["disabled"]>;
  declare spellcheck: FakeOwn["spellcheck"];
  declare items: FakeOwn["items"];
  declare size: FakeOwn["size"];
  declare value: FakeOwn["value"];
  declare checked: BooleanInput<FakeOwn["checked"]>;
  declare form: FakeOwn["form"];

  ngOnChanges(changes: SimpleChanges): void {
    this.#wrapper.write(changes);
  }
}

let initialised = false;
/** Sets up Angular's test bed for a browser, once for the file. */
export function initTestBed(): void {
  if (initialised) return;
  initialised = true;
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting(), {
    teardown: { destroyAfterEach: true },
  });
}

export function resetWrites(): void {
  writes.length = 0;
  writesInZone.length = 0;
}
