import type { Catalogue, CatalogueEntry, CatalogueEvent, ControlledProp } from "../catalogue.ts";
import type { SlotNode } from "../slot-content.ts";
import type { SandboxState } from "../state.ts";

/**
 * What a snippet says of a property, whichever framework writes it: a flag (a boolean that is on),
 * a number, or text. A boolean that is off where its default is on is text, `false`: no framework
 * can leave the attribute out to say it, since the element would then take its default, and every
 * one of them passes the string through to a property that reads `"false"` as false.
 */
export type SnippetValue =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "number"; readonly text: string }
  | { readonly kind: "flag" };

export interface SnippetProp {
  /** The property's name, as a script and Angular's property bindings write it. */
  readonly name: string;
  /** The attribute's name, as HTML, React and Vue write it. */
  readonly attribute: string;
  readonly value: SnippetValue;
}

/**
 * A node of what the element holds: text, or an element with the properties that set it apart from
 * its defaults and the nodes inside it. An element that is a child of a named slot carries the
 * slot's name, written as the `slot` attribute in every framework: a custom element's child takes
 * it as it is, in HTML, JSX, Vue's templates and Angular's alike.
 */
export interface SnippetText {
  readonly kind: "text";
  readonly text: string;
}

export interface SnippetElement {
  readonly kind: "element";
  readonly tag: string;
  readonly slot?: string;
  readonly props: readonly SnippetProp[];
  readonly children: readonly SnippetNode[];
}

export type SnippetNode = SnippetText | SnippetElement;

export interface SnippetModel {
  readonly tag: string;
  /** Each property that differs from its default, in the catalogue's order. */
  readonly props: readonly SnippetProp[];
  /** What the element holds, its slots' nodes one after another in the order of the catalogue's slots. */
  readonly content: readonly SnippetNode[];
  /** Whether text of a named slot was written in a span, as the preview draws it. */
  readonly wrapsText: boolean;
  readonly events: readonly CatalogueEvent[];
}

/** A snippet and what a reader needs to know that depends on the framework or its version. */
export interface Snippet {
  readonly code: string;
  readonly notes: readonly string[];
}

export type SnippetWriter = (
  state: SandboxState,
  entry: CatalogueEntry,
  catalogue: Catalogue,
) => Snippet;

/** What is said once, of every framework, when text of a named slot is written in a span. */
export const WRAPPED_TEXT_NOTE =
  "A slot takes elements, not bare text, so the text of a named slot is written in a span with the slot attribute, as the preview draws it.";

function valueOf(prop: ControlledProp, value: string | number | boolean): SnippetValue | undefined {
  if (value === prop.control.default) return undefined;
  if (typeof value === "boolean") return value ? { kind: "flag" } : { kind: "text", text: "false" };
  if (typeof value === "number") return { kind: "number", text: String(value) };
  return { kind: "text", text: value };
}

function propsModel(
  controlled: readonly ControlledProp[],
  values: Readonly<Record<string, string | number | boolean>>,
): SnippetProp[] {
  const props: SnippetProp[] = [];
  for (const prop of controlled) {
    const set = values[prop.name];
    const value = set === undefined ? undefined : valueOf(prop, set);
    if (value !== undefined) props.push({ name: prop.name, attribute: prop.attribute, value });
  }
  return props;
}

/**
 * The properties an element of the tree may have, found in the catalogue directly: the tree was
 * checked when the state was made (`checkSlots`), so it holds no property the element lacks or the
 * frame forbids, and the writers need not import the checker. They are fetched apart from the page,
 * and a module they share with the page makes a script of its own that every visit fetches.
 */
function propsOfNode(tag: string, catalogue: Catalogue): readonly ControlledProp[] {
  return catalogue.components.find((component) => component.tag === tag)?.props ?? [];
}

/**
 * Texts side by side as one text. A template reads the delimiters of the whole of a run of text, so
 * a `{` at the end of one and a `{ x }}` at the start of the next, each plain alone, would together be
 * an expression; no writer is given two texts to join, and a person who reads the snippet sees the
 * text the page holds.
 */
function joinTexts(nodes: readonly SnippetNode[]): SnippetNode[] {
  const joined: SnippetNode[] = [];
  for (const node of nodes) {
    const last = joined.at(-1);
    if (node.kind === "text" && last?.kind === "text") {
      joined[joined.length - 1] = { kind: "text", text: last.text + node.text };
    } else {
      joined.push(node);
    }
  }
  return joined;
}

/**
 * A node as the snippet writes it. An empty text outside a named slot is left out: the frame draws
 * it as an empty text node, which its slot counts as assigned, but nothing of it can be seen.
 */
function nodeModel(node: SlotNode, slot: string, catalogue: Catalogue): SnippetNode[] {
  if (typeof node === "string") {
    return node === "" ? [] : [{ kind: "text", text: node }];
  }
  return [
    {
      kind: "element",
      tag: node.tag,
      ...(slot === "" ? {} : { slot }),
      props: propsModel(propsOfNode(node.tag, catalogue), node.props),
      children: joinTexts(node.children.flatMap((child) => nodeModel(child, "", catalogue))),
    },
  ];
}

/** What the sandbox shows, as the properties that set it apart from the element's defaults. */
export function snippetModel(
  state: SandboxState,
  entry: CatalogueEntry,
  catalogue: Catalogue,
): SnippetModel {
  let wrapsText = false;
  const content = entry.slots.flatMap((slot): SnippetNode[] =>
    (state.slots[slot.name] ?? []).flatMap((node) => {
      // The preview wraps a named slot's text in a span that carries the slot's name, and hides it
      // where the text is empty, which a component still counts as content of the slot.
      if (typeof node === "string" && slot.name !== "") {
        wrapsText = true;
        const text: SnippetText[] = node === "" ? [] : [{ kind: "text", text: node }];
        const hidden: SnippetProp[] =
          node === "" ? [{ name: "hidden", attribute: "hidden", value: { kind: "flag" } }] : [];
        return [
          { kind: "element", tag: "span", slot: slot.name, props: hidden, children: text },
        ] satisfies SnippetNode[];
      }
      return nodeModel(node, slot.name, catalogue);
    }),
  );
  return {
    tag: entry.tag,
    props: propsModel(entry.props, state.props),
    content: joinTexts(content),
    wrapsText,
    events: entry.events,
  };
}

/** `idgChange` as `IdgChange`, `my-event` as `MyEvent`: the name a handler is given. */
export function handlerSuffix(eventName: string): string {
  return eventName
    .split("-")
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * A trailing comment naming the type of an event's detail, only where the catalogue's text is a
 * plain type name: it is a type written in the library's source, and anything else (an object
 * type, a union, `void`) is left out rather than put into a comment of a script.
 */
export function detailComment(event: CatalogueEvent): string {
  return /^[A-Za-z][A-Za-z0-9_]*$/.test(event.detail) && event.detail !== "void"
    ? ` // ${event.detail}`
    : "";
}

/** What a stub logs: the event's detail, or the event itself when it carries none. */
export function loggedOf(event: CatalogueEvent): string {
  return event.detail === "void" ? "event" : "event.detail";
}
