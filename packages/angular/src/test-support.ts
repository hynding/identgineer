// What the tests of the directives share: a stand-in for a Stencil element, whose properties are
// accessors of the prototype as Stencil's are, and a directive for it made as the generated ones are.
import "@angular/compiler";
import {
  Component,
  Directive,
  forwardRef,
  output,
  type OnChanges,
  type OutputEmitterRef,
  type SimpleChanges,
  type Type,
} from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { ELEMENT_WRAPPER, ElementWrapper, type BooleanInput } from "./element-wrapper";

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
/** Whether each definition a directive asked for ran in Angular's zone, in order. */
export const definesInZone: boolean[] = [];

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
/** How many times a directive asked for its element to be defined. */
export function definitions(): number {
  return defined;
}

/** Registers a fake element under a tag, as `defineCustomElement` of a component does, once. */
function defineFake(tag: string): void {
  defined += 1;
  definesInZone.push(Reflect.get(globalThis, "Zone") !== undefined && isInZone());
  if (customElements.get(tag) !== undefined) return;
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
  customElements.define(tag, Fake);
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

/** The type of a directive for a fake element, as the generator writes one for an element with a model. */
export interface FakeDirective extends OnChanges {
  readonly element: FakeElement;
  readonly idgChange: OutputEmitterRef<CustomEvent<{ value: string }>>;
}

/** A directive for a fake element under `tag`, made as the generator makes one: a test may name a real tag. */
export function fakeDirective(tag: string): new () => FakeDirective {
  @Directive({
    selector: tag,
    inputs: ["label", "disabled", "spellcheck", "items", "size", "value", "checked", "form"],
    providers: [{ provide: ELEMENT_WRAPPER, useExisting: forwardRef(() => Fake) }],
  })
  class Fake implements FakeDirective {
    readonly #wrapper = new ElementWrapper<FakeElement>({
      define: () => {
        defineFake(tag);
      },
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
  return Fake;
}

export const FakeDirective = fakeDirective(FAKE_TAG);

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
  definesInZone.length = 0;
}

/** A host component for a template that needs no state of its own. */
export function templateHost(template: string, imports: readonly Type<unknown>[]): Type<unknown> {
  @Component({ selector: "test-host", imports: [...imports], template })
  class Host {
    /** What the host renders, for a failing test to show. */
    readonly template = template;
  }
  return Host;
}
