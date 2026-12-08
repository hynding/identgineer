import type { CatalogueEntry, PropValue } from "./catalogue.ts";
import type { SandboxState } from "./state.ts";

/** An attribute's text for a value: a boolean is present or `"false"`, as Stencil reads them. */
function attributeText(value: PropValue): string {
  if (value === true) return "";
  return typeof value === "string" ? value : String(value);
}

/** The element the frame draws and what it was drawn with, so the next state can update it. */
export interface Preview {
  readonly element: HTMLElement;
  readonly state: SandboxState;
}

/**
 * Draws a checked state in the frame's root: the component's element, made with `createElement`,
 * each property set through its attribute and the slot's text as a text node, with a listener for
 * each event the component declares. Nothing is ever parsed as markup. A state of the same
 * component that only sets or changes properties updates the element in place, setting only the
 * properties whose values differ from the state before, never those the element's attributes now
 * differ in, so what a visitor did in the preview (an item opened, a box ticked, a dialog closed)
 * stays through any change but one of that property; one that unsets a property, or of another
 * component, draws a new element, as a component reads a removed attribute as empty rather than as
 * its default.
 */
export function drawPreview(
  root: HTMLElement,
  entry: CatalogueEntry,
  state: SandboxState,
  previous: Preview | undefined,
  onEvent: (name: string, detail: unknown) => void,
): Preview {
  const unsets = Object.keys(previous?.state.props ?? {}).some((name) => !(name in state.props));
  const reuse = previous?.state.tag === state.tag && !unsets;
  const element = reuse ? previous.element : root.ownerDocument.createElement(state.tag);
  for (const prop of entry.props) {
    const value = state.props[prop.name];
    if (value === undefined || (reuse && previous.state.props[prop.name] === value)) continue;
    element.setAttribute(prop.attribute, attributeText(value));
  }
  if (!reuse || previous.state.slot !== state.slot) {
    element.replaceChildren(
      ...(state.slot === "" ? [] : [root.ownerDocument.createTextNode(state.slot)]),
    );
  }
  if (!reuse) {
    for (const event of entry.events) {
      element.addEventListener(event.name, (fired) => {
        onEvent(event.name, (fired as CustomEvent<unknown>).detail);
      });
    }
    root.replaceChildren(element);
  }
  return { element, state };
}
