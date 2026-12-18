import type { Catalogue, CatalogueEntry, ControlledProp, PropValue } from "./catalogue.ts";
import {
  propsOfElement,
  sameNodes,
  sameShape,
  type SlotContent,
  type SlotNode,
} from "./slot-content.ts";
import type { SandboxState } from "./state.ts";

/** An attribute's text for a value that is not a boolean. */
function attributeText(value: Exclude<PropValue, boolean>): string {
  return typeof value === "string" ? value : String(value);
}

/**
 * Gives an element what the state sets for a property of the catalogue. A boolean is the element's
 * property, true or false: a component made as a form control reads the attribute `"false"` as
 * true, and the attribute is no more than a way to say the property. Any other value is its
 * attribute.
 */
function setProp(element: HTMLElement, prop: ControlledProp, value: PropValue): void {
  if (typeof value === "boolean") {
    (element as unknown as Record<string, unknown>)[prop.name] = value;
  } else {
    element.setAttribute(prop.attribute, attributeText(value));
  }
}

/**
 * A node the frame drew for a slot's content, with the text node that holds its text when it is
 * text, and what it drew for its children, so the next state can change its text in place.
 */
interface Drawn {
  readonly node: ChildNode;
  readonly text?: Text;
  readonly children: readonly Drawn[];
}

/** The element the frame draws and what it was drawn with, so the next state can update it. */
export interface Preview {
  readonly element: HTMLElement;
  readonly state: SandboxState;
  /** What the frame drew in the element for each slot, by the slot's name. */
  readonly drawn: Readonly<Record<string, readonly Drawn[]>>;
}

/**
 * Draws a slot's nodes: text as a text node, an element with `createElement`, each property its
 * component has a control for set through that control's attribute, and its children the same way.
 * Nothing is parsed as markup. The frame gives each node of a named slot its `slot` attribute
 * itself, by the slot the content is for, and wraps text there in a `span` that can carry it.
 */
function drawNodes(
  document: Document,
  nodes: readonly SlotNode[],
  catalogue: Catalogue,
  slot: string | undefined,
): Drawn[] {
  return nodes.map((node): Drawn => {
    if (typeof node === "string") {
      const text = document.createTextNode(node);
      if (slot === undefined || slot === "") return { node: text, text, children: [] };
      const wrapper = document.createElement("span");
      wrapper.setAttribute("slot", slot);
      // An empty text is hidden, so the slot it is in lays out as if it held nothing there.
      wrapper.toggleAttribute("hidden", node === "");
      wrapper.append(text);
      return { node: wrapper, text, children: [] };
    }
    const element = document.createElement(node.tag);
    for (const prop of propsOfElement(node.tag, catalogue)) {
      const value = node.props[prop.name];
      if (value !== undefined) setProp(element, prop, value);
    }
    if (slot !== undefined && slot !== "") element.setAttribute("slot", slot);
    const children = drawNodes(document, node.children, catalogue, undefined);
    element.append(...children.map((child) => child.node));
    return { node: element, children };
  });
}

/** Changes the text of nodes drawn for a tree of the same shape, in place. */
function updateText(
  drawn: readonly Drawn[],
  before: readonly SlotNode[],
  after: readonly SlotNode[],
) {
  after.forEach((node, index) => {
    const was = before[index];
    const at = drawn[index];
    if (at === undefined || was === undefined) return;
    if (typeof node === "string") {
      if (at.text !== undefined && at.text.data !== node) {
        at.text.data = node;
        if (at.node !== at.text) (at.node as Element).toggleAttribute("hidden", node === "");
      }
    } else if (typeof was !== "string") {
      updateText(at.children, was.children, node.children);
    }
  });
}

/**
 * Draws each slot's content in the element. A slot whose content is the same as before is left as
 * it is; one whose tree is the same but for its text has that text changed in place, so the
 * elements in it keep what the visitor did in them; any other has its nodes replaced, where they
 * were among the element's children, and no other slot's nodes are touched.
 */
function drawSlots(
  element: HTMLElement,
  entry: CatalogueEntry,
  slots: SlotContent,
  catalogue: Catalogue,
  previous: Preview | undefined,
): Record<string, readonly Drawn[]> {
  const drawn: Record<string, readonly Drawn[]> = {};
  const document = element.ownerDocument;
  // From the last slot back, so each slot's nodes go before those of the slots after it.
  let anchor: ChildNode | null = null;
  for (const slot of [...entry.slots].reverse()) {
    const before = previous?.state.slots[slot.name] ?? [];
    const after = slots[slot.name] ?? [];
    const was = previous?.drawn[slot.name] ?? [];
    let nodes = was;
    if (previous !== undefined && sameShape(before, after)) {
      if (!sameNodes(before, after)) updateText(was, before, after);
    } else {
      for (const node of was) node.node.remove();
      nodes = drawNodes(document, after, catalogue, slot.name);
      for (const node of nodes) element.insertBefore(node.node, anchor);
    }
    drawn[slot.name] = nodes;
    anchor = nodes.find((node) => node.node.parentNode === element)?.node ?? anchor;
  }
  return drawn;
}

/**
 * Draws a checked state in the frame's root: the component's element, made with `createElement`,
 * each property set through its attribute and each slot's content drawn as its tree
 * (`drawNodes`), with a listener for each event the component declares. Nothing is ever parsed as
 * markup. A state of the same component that only sets or changes properties, or changes slot
 * content, updates the element in place, setting only the properties whose values differ from the
 * state before, never those the element's attributes now differ in, and drawing again only the
 * slots whose content changed, so what a visitor did in the preview (an item opened, a box ticked,
 * a dialog closed) stays through any change but one of that property or slot; one that unsets a
 * property, or of another component, draws a new element, as a component reads a removed
 * attribute as empty rather than as its default.
 */
export function drawPreview(
  root: HTMLElement,
  entry: CatalogueEntry,
  state: SandboxState,
  previous: Preview | undefined,
  onEvent: (name: string, detail: unknown) => void,
  catalogue: Catalogue,
): Preview {
  const unsets = Object.keys(previous?.state.props ?? {}).some((name) => !(name in state.props));
  const reuse = previous?.state.tag === state.tag && !unsets;
  const element = reuse ? previous.element : root.ownerDocument.createElement(state.tag);
  for (const prop of entry.props) {
    const value = state.props[prop.name];
    if (value === undefined || (reuse && previous.state.props[prop.name] === value)) continue;
    setProp(element, prop, value);
  }
  const drawn = drawSlots(element, entry, state.slots, catalogue, reuse ? previous : undefined);
  if (!reuse) {
    for (const event of entry.events) {
      // An element taken out of the preview is not the visitor's any more: what it fires as it
      // goes (a popover open as it is removed fires its close) is not theirs to read.
      element.addEventListener(event.name, (fired) => {
        if (element.isConnected) onEvent(event.name, (fired as CustomEvent<unknown>).detail);
      });
    }
    root.replaceChildren(element);
  }
  return { element, state, drawn };
}
