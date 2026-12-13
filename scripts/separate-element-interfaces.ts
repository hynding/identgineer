export interface ElementInterface {
  /** The generated interface of the element, such as `HTMLIdgInputElement`, or `IdgInput`. */
  readonly element: string;
  /** The type it extends beside the component's: `HTMLStencilElement`, or `HTMLElement`. */
  readonly base: string;
  /** The generated interface of its properties, such as `IdgInput`. */
  readonly component: string;
  /** Properties the component declares itself, with a type `HTMLElement` declares differently. */
  readonly properties: readonly string[];
}

/**
 * Stencil writes `interface HTMLIdgInputElement extends Components.IdgInput, HTMLStencilElement`,
 * which a compiler that checks declarations refuses when the component's property has a type other
 * than the one `HTMLElement` gives it. The component's own type is the API, so the element
 * interface takes everything of `HTMLStencilElement` except those properties.
 */
export function separateElementInterfaces(
  source: string,
  interfaces: readonly ElementInterface[],
): string {
  return interfaces.reduce((text, { element, base: baseName, component, properties }) => {
    const base = `interface ${element} extends Components.${component}, ${baseName} {`;
    const separated = `interface ${element} extends Components.${component}, Omit<${baseName}, ${properties.map((name) => JSON.stringify(name)).join(" | ")}> {`;
    if (text.includes(separated)) return text;
    const found = text.split(base).length - 1;
    if (found !== 1) {
      throw new Error(
        `${element}: expected its declaration once in the generated declarations, found ${String(found)}`,
      );
    }
    return text.replace(base, separated);
  }, source);
}
