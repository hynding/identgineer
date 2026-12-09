import type { PropValue } from "./catalogue.ts";
import { ELEMENTS, TEXT, type SlotElement, type SlotNode } from "./slot-content.ts";

/**
 * The page's editor of a slot shows its content as a list of blocks, each one node of the slot:
 * text, or one element with its text and its properties. These are the edits it makes to that
 * list. What an edit makes is checked whole afterwards (`tryEdit`), so an edit here only says
 * where it goes, and, for a block already there, what its control was drawn for (`blockShape`):
 * the block at that place may be another since, once an address of the same component opened.
 */
export type BlockEdit =
  | { readonly op: "add"; readonly node: SlotNode }
  | { readonly op: "text"; readonly index: number; readonly text: string; readonly drawn: string }
  | {
      readonly op: "prop";
      readonly index: number;
      readonly name: string;
      readonly value: PropValue | undefined;
      readonly drawn: string;
    }
  | { readonly op: "move"; readonly index: number; readonly by: -1 | 1; readonly drawn: string }
  | { readonly op: "remove"; readonly index: number; readonly drawn: string };

/** How the editor shows a block: what of it the visitor can change. */
export type BlockView =
  | { readonly kind: "text"; readonly text: string }
  /** An element with text, or none for one that takes no children (`text` undefined). */
  | { readonly kind: "element"; readonly tag: string; readonly text: string | undefined }
  /** A list, its items' text one per line. */
  | { readonly kind: "list"; readonly tag: string; readonly text: string }
  /**
   * An element holding more than text, which only an address can give: it can be moved and
   * removed, and its properties set, but its content is kept as it is.
   */
  | { readonly kind: "nested"; readonly tag: string };

/** The text of nodes that are at most one text node, or none when they hold more. */
function soleText(nodes: readonly SlotNode[]): string | undefined {
  if (nodes.length === 0) return "";
  const [only] = nodes;
  return nodes.length === 1 && typeof only === "string" ? only : undefined;
}

const LIST_TAGS: ReadonlySet<string> = new Set(["ul", "ol"]);

/** The lines of a list's items, when each item holds at most text. */
function listText(element: SlotElement): string | undefined {
  const lines: string[] = [];
  for (const item of element.children) {
    const line = typeof item === "string" ? undefined : soleText(item.children);
    if (line === undefined) return undefined;
    lines.push(line);
  }
  return lines.join("\n");
}

export function blockOf(node: SlotNode): BlockView {
  if (typeof node === "string") return { kind: "text", text: node };
  if (LIST_TAGS.has(node.tag)) {
    const text = listText(node);
    return text === undefined
      ? { kind: "nested", tag: node.tag }
      : { kind: "list", tag: node.tag, text };
  }
  if (!(ELEMENTS[node.tag] ?? []).includes(TEXT)) {
    return node.children.length === 0
      ? { kind: "element", tag: node.tag, text: undefined }
      : { kind: "nested", tag: node.tag };
  }
  const text = soleText(node.children);
  return text === undefined
    ? { kind: "nested", tag: node.tag }
    : { kind: "element", tag: node.tag, text };
}

/**
 * What a block's controls show of it: text, or an element by its tag and whether its text, a list's
 * items or more than text. A control edits a block only of the shape it was drawn for, so a field
 * drawn for text never writes into an element in its place, nor over content it did not show.
 */
export function blockShape(node: SlotNode): string {
  const view = blockOf(node);
  return view.kind === "text" ? "text" : `${view.kind} ${view.tag}`;
}

/** Whether a block's controls show its text, which a text edit then replaces whole. */
function showsText(view: BlockView): boolean {
  return view.kind !== "nested" && view.text !== undefined;
}

/** A new block of a tag the slot takes: empty text, or the element with nothing in it. */
export function newBlock(tag: string): SlotNode {
  return tag === TEXT ? "" : { tag, props: {}, children: [] };
}

/**
 * The nodes a new block of a tag takes once it holds text: itself, its text node, and a list's
 * first item. The editor offers to add a block only where there is room for that much, so no block
 * is added that could not then be given its text.
 */
export function nodesToFill(tag: string): number {
  if (tag === TEXT) return 1;
  if (LIST_TAGS.has(tag)) return 3;
  return (ELEMENTS[tag] ?? []).includes(TEXT) ? 2 : 1;
}

/** The content a block's text gives it: its text, an element's one text node or a list's items. */
function withText(node: SlotNode, text: string): SlotNode {
  if (typeof node === "string") return text;
  if (LIST_TAGS.has(node.tag)) {
    const items = text === "" ? [] : text.split("\n");
    return {
      ...node,
      children: items.map((line) => ({
        tag: "li",
        props: {},
        children: line === "" ? [] : [line],
      })),
    };
  }
  return { ...node, children: text === "" ? [] : [text] };
}

function withProp(node: SlotNode, name: string, value: PropValue | undefined): SlotNode {
  if (typeof node === "string") return node;
  const props: Record<string, PropValue> = Object.create(null) as Record<string, PropValue>;
  for (const [key, current] of Object.entries(node.props)) if (key !== name) props[key] = current;
  if (value !== undefined) props[name] = value;
  return { ...node, props };
}

/**
 * A slot's nodes after an edit, or none for an edit of a block that is not there, not the shape its
 * control was drawn for, or whose text its control does not show.
 */
export function applyBlockEdit(
  nodes: readonly SlotNode[],
  edit: BlockEdit,
): SlotNode[] | undefined {
  if (edit.op === "add") return [...nodes, edit.node];
  const node = nodes[edit.index];
  if (node === undefined || blockShape(node) !== edit.drawn) return undefined;
  const next = [...nodes];
  switch (edit.op) {
    case "text":
      if (!showsText(blockOf(node))) return undefined;
      next[edit.index] = withText(node, edit.text);
      return next;
    case "prop":
      next[edit.index] = withProp(node, edit.name, edit.value);
      return next;
    case "remove":
      next.splice(edit.index, 1);
      return next;
    case "move": {
      const other = nodes[edit.index + edit.by];
      if (other === undefined) return undefined;
      next[edit.index + edit.by] = node;
      next[edit.index] = other;
      return next;
    }
  }
}
