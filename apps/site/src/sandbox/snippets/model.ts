import type { CatalogueEntry, CatalogueEvent, ControlledProp } from "../catalogue.ts";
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
 * The content of the element's default slot. Text only today; the nodes of an element tree (text and
 * allowlisted elements) are a later kind of node, and each framework's `writeSlot` is the one place
 * to teach what it writes for one.
 */
export interface SlotNode {
  readonly kind: "text";
  readonly text: string;
}

export interface SnippetModel {
  readonly tag: string;
  /** Each property that differs from its default, in the catalogue's order. */
  readonly props: readonly SnippetProp[];
  readonly slot: readonly SlotNode[];
  readonly events: readonly CatalogueEvent[];
}

/** A snippet and what a reader needs to know that depends on the framework or its version. */
export interface Snippet {
  readonly code: string;
  readonly notes: readonly string[];
}

export type SnippetWriter = (state: SandboxState, entry: CatalogueEntry) => Snippet;

/** The default slot's content as nodes: the one place that reads the state's slot. */
export function slotNodes(state: SandboxState): readonly SlotNode[] {
  return state.slot === "" ? [] : [{ kind: "text", text: state.slot }];
}

function valueOf(prop: ControlledProp, value: string | number | boolean): SnippetValue | undefined {
  const fallback = prop.control.default ?? (prop.control.kind === "boolean" ? false : undefined);
  if (value === fallback) return undefined;
  if (typeof value === "boolean") return value ? { kind: "flag" } : { kind: "text", text: "false" };
  if (typeof value === "number") return { kind: "number", text: String(value) };
  return { kind: "text", text: value };
}

/** What the sandbox shows, as the properties that set it apart from the element's defaults. */
export function snippetModel(state: SandboxState, entry: CatalogueEntry): SnippetModel {
  const props: SnippetProp[] = [];
  for (const prop of entry.props) {
    const set = state.props[prop.name];
    const value = set === undefined ? undefined : valueOf(prop, set);
    if (value !== undefined) props.push({ name: prop.name, attribute: prop.attribute, value });
  }
  return { tag: entry.tag, props, slot: slotNodes(state), events: entry.events };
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
