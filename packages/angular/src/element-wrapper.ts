import { ElementRef, inject, InjectionToken, NgZone, type SimpleChanges } from "@angular/core";

/** What a boolean input accepts: its value, or the empty text of a bare attribute (`<idg-button disabled>`). */
export type BooleanInput<Value> = Value | "";

/** The event an element's handler receives, by the handler's name in its JSX interface: `onIdgChange`. */
export type ElementEvent<Own, Handler extends keyof Own> =
  NonNullable<Own[Handler]> extends (event: infer Event) => unknown ? Event : never;

export interface WrapperDefinition {
  /** The element's `defineCustomElement`: it registers the element and those it uses. */
  readonly define: () => void;
  /** The properties whose type is boolean: a bare attribute (`<idg-x disabled>`) is `true` for them. */
  readonly booleanProperties?: readonly string[];
  /**
   * Inputs that are set on the element as attributes, though its JSX interface has them: `form`, and
   * `name` of the button. The element has no property for them that would do the same (`el.form` is
   * the form it is in), so they are written as attributes.
   */
  readonly attributes?: readonly string[];
}

/** What the directive of an element with a model gives the forms entry, which finds it on the element. */
export interface WrappedElement {
  readonly element: Element;
}

/** Provided by the directive of each element that has a model, for the value accessor of the forms entry. */
export const ELEMENT_WRAPPER = /*#__PURE__*/ new InjectionToken<WrappedElement>(
  "@identgineer/angular ELEMENT_WRAPPER",
);

/** An attribute's text: nothing for a value that is absent, `false` or not text; a boolean attribute's `true` is empty. */
function attributeText(value: unknown): string | undefined {
  if (value === true) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

/**
 * What a generated directive does with its element. It defines the element when the directive is made,
 * and upgrades it right away: the first element of a tag is made before its directive defines the
 * tag, and one that is out of the document then (projected into a conditional `<ng-content>`, or in a
 * component checked before it is attached) is not upgraded by the definition. Written un-upgraded,
 * its inputs would be own properties that the element's class fields overwrite when it upgrades
 * later, so an input with a default would be lost. It then writes each input that changed: a property as a
 * property, so a boolean, an object or the string `"false"` arrives as itself, and `form` (and the
 * button's `name`) as an attribute. An input that becomes `undefined` puts back the value the element
 * had before it was first written. On a server there is no registry: nothing is defined or written.
 *
 * Stencil re-renders an element on tasks of its own after a write or an upgrade; the definition, the
 * upgrade and the writes run outside Angular's zone, so that those tasks do not make a zone app check
 * the whole page again.
 */
export class ElementWrapper<Target extends object> {
  readonly element: Target = inject<ElementRef<Target>>(ElementRef).nativeElement;
  readonly #zone = inject(NgZone);
  readonly #inBrowser = typeof customElements !== "undefined";
  readonly #booleans: ReadonlySet<string>;
  readonly #attributes: ReadonlySet<string>;
  readonly #original = new Map<string, unknown>();
  readonly #writtenAttributes = new Set<string>();

  constructor(definition: WrapperDefinition) {
    this.#booleans = new Set(definition.booleanProperties);
    this.#attributes = new Set(definition.attributes);
    if (!this.#inBrowser) return;
    this.#zone.runOutsideAngular(() => {
      definition.define();
      customElements.upgrade(this.element as Node);
    });
  }

  /** Writes what changed, from the directive's `ngOnChanges`. */
  write(changes: SimpleChanges): void {
    if (!this.#inBrowser) return;
    this.#zone.runOutsideAngular(() => {
      for (const [name, change] of Object.entries(changes)) {
        const value: unknown = change.currentValue;
        if (this.#attributes.has(name)) this.#writeAttribute(name, value);
        else this.#writeProperty(name, value);
      }
    });
  }

  #writeProperty(name: string, given: unknown): void {
    const target = this.element as Record<string, unknown>;
    const value = given === "" && this.#booleans.has(name) ? true : given;
    if (value === undefined) {
      if (!this.#original.has(name)) return;
      target[name] = this.#original.get(name);
      this.#original.delete(name);
      return;
    }
    if (!this.#original.has(name)) this.#original.set(name, target[name]);
    target[name] = value;
  }

  #writeAttribute(name: string, value: unknown): void {
    const element = this.element as unknown as Element;
    const text = attributeText(value);
    if (text === undefined) {
      if (this.#writtenAttributes.delete(name)) element.removeAttribute(name);
      return;
    }
    this.#writtenAttributes.add(name);
    if (element.getAttribute(name) !== text) element.setAttribute(name, text);
  }
}
