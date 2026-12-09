import {
  SANDBOX_LIMITS,
  entryOf,
  fitsControl,
  holdsControl,
  isWellFormed,
  type Catalogue,
  type CatalogueEntry,
  type Control,
  type PropValue,
} from "./catalogue.ts";
import { applyBlockEdit, type BlockEdit } from "./slot-blocks.ts";
import {
  checkSlots,
  contentSize,
  readCompactNodes,
  type ContentBound,
  sameNodes,
  sameShape,
  writeCompactNodes,
  type SlotContent,
  type SlotNode,
} from "./slot-content.ts";

/** What the preview shows: a component, the properties set on it and its slots' content. */
export interface SandboxState {
  readonly tag: string;
  readonly props: Readonly<Record<string, PropValue>>;
  readonly slots: SlotContent;
}

/** A map with no prototype, so no name a visitor or a message gives can reach `Object.prototype`. */
function emptyProps(): Record<string, PropValue> {
  return Object.create(null) as Record<string, PropValue>;
}

/** The state a component starts in: its example's settings and slot content. */
export function startState(entry: CatalogueEntry): SandboxState {
  const props = emptyProps();
  for (const [name, value] of Object.entries(entry.start.props)) props[name] = value;
  return { tag: entry.tag, props, slots: entry.start.slots };
}

/**
 * A state as untrusted data (a message, a value from the page's controls) checked against the
 * catalogue: a known component, an own property for each name, every name a property with a
 * control, every value one that control takes, and its slots' content one their editors take
 * (`checkSlots`). Anything else refuses the whole.
 */
export function checkState(input: unknown, catalogue: Catalogue): SandboxState | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const { tag, props, slots } = input as Record<string, unknown>;
  const entry = typeof tag === "string" ? entryOf(catalogue, tag) : undefined;
  if (entry === undefined) return undefined;
  const content = checkSlots(slots, entry, catalogue);
  if (content === undefined) return undefined;
  if (typeof props !== "object" || props === null || Array.isArray(props)) return undefined;
  // No bound on the number of names is needed: each must be a property of the entry, of which the
  // catalogue holds at most SANDBOX_LIMITS.props, so one name too many is one the entry has not.
  const names = Object.keys(props);
  const checked = emptyProps();
  for (const name of names) {
    const prop = entry.props.find((candidate) => candidate.name === name);
    const value: unknown = (props as Record<string, unknown>)[name];
    if (prop === undefined || !fitsControl(prop.control, value)) return undefined;
    checked[name] = value;
  }
  return { tag: entry.tag, props: checked, slots: content };
}

/**
 * An edit from one of the page's controls, with the component whose control made it and the
 * opening of a state it was drawn in (`drawnIn`): the page counts each state it opens, by an
 * address, a component chosen or a reset, and a control keeps the count it was drawn at.
 */
export type StateEdit =
  | {
      readonly tag: string;
      readonly drawnIn: number;
      readonly kind: "prop";
      readonly name: string;
      readonly value: PropValue | undefined;
    }
  | {
      readonly tag: string;
      readonly drawnIn: number;
      readonly kind: "content";
      readonly slot: string;
      readonly edit: BlockEdit;
    };

/** The slots with one slot's nodes replaced, in the catalogue's order, an empty slot left out. */
function withSlot(
  entry: CatalogueEntry,
  slots: SlotContent,
  name: string,
  nodes: readonly SlotNode[],
): SlotContent {
  const next = Object.create(null) as Record<string, readonly SlotNode[]>;
  for (const slot of entry.slots) {
    const content = slot.name === name ? nodes : slots[slot.name];
    if (content !== undefined && content.length > 0) next[slot.name] = content;
  }
  return next;
}

/**
 * Why an edit was not made: it is gone (from a control drawn before the state now open was opened,
 * or for a block no longer there), the state it makes would pass a bound of
 * the slots' content, its address would be longer than an address is read
 * (`SANDBOX_LIMITS.fragment`), or its text holds half a character or a control character, which an address cannot keep.
 */
export type EditRefusal = "gone" | ContentBound | "address" | "unpaired" | "control";

/** The text an edit writes: a property's value, a block's text or the text of a block it adds. */
function textsWritten(edit: StateEdit): string[] {
  const texts = (node: SlotNode): string[] =>
    typeof node === "string"
      ? [node]
      : [
          ...Object.values(node.props).filter(
            (value): value is string => typeof value === "string",
          ),
          ...node.children.flatMap(texts),
        ];
  if (edit.kind === "prop") return typeof edit.value === "string" ? [edit.value] : [];
  const block = edit.edit;
  if (block.op === "text") return [block.text];
  if (block.op === "add") return texts(block.node);
  if (block.op === "prop") return typeof block.value === "string" ? [block.value] : [];
  return [];
}

export type EditOutcome = { readonly state: SandboxState } | { readonly refused: EditRefusal };

/**
 * The state after an edit from a control, or why it is not made: the edit is from a control drawn
 * before the state now open was opened (`generation`, the page's count of openings), whatever it
 * edits and even where the state opened has a control of the same name and a block of the same
 * kind in its place, as the opened address is the state to show, and an edit the visitor made to
 * the one before is not an edit of it; or it is of a block no longer there, or would take the
 * slots' content past its bounds or the address past its length, so that
 * every state the page holds is one its address gives back. The controls take only values the
 * catalogue does, so a state it refuses otherwise is a mistake in the page, and throws rather than
 * reach the address or the frame.
 */
export function tryEdit(
  current: SandboxState | undefined,
  edit: StateEdit,
  catalogue: Catalogue,
  generation: number,
): EditOutcome {
  if (edit.drawnIn !== generation || current?.tag !== edit.tag) return { refused: "gone" };
  const entry = entryOf(catalogue, current.tag);
  if (entry === undefined) return { refused: "gone" };
  const written = textsWritten(edit);
  if (!written.every(isWellFormed)) return { refused: "unpaired" };
  if (written.some(holdsControl)) return { refused: "control" };
  const refused = () => new Error(`An edit of ${edit.tag} made a state the catalogue refuses`);
  let next: SandboxState;
  if (edit.kind === "content") {
    if (!entry.slots.some((slot) => slot.name === edit.slot)) throw refused();
    const nodes = applyBlockEdit(current.slots[edit.slot] ?? [], edit.edit);
    if (nodes === undefined) return { refused: "gone" };
    // A slot whose one block of text is typed away is left out, as empty: it would draw nothing,
    // and the address need not name it. Other blocks, empty ones too, stay as the visitor left them.
    const emptied = edit.edit.op === "text" && nodes.length === 1 && nodes[0] === "";
    next = { ...current, slots: withSlot(entry, current.slots, edit.slot, emptied ? [] : nodes) };
    const { over } = contentSize(next.slots);
    if (over !== undefined) return { refused: over };
  } else {
    const props = emptyProps();
    for (const [name, value] of Object.entries(current.props)) {
      if (name !== edit.name) props[name] = value;
    }
    if (edit.value !== undefined) props[edit.name] = edit.value;
    next = { ...current, props };
  }
  const checked = checkState(next, catalogue);
  const address = checked === undefined ? undefined : encodeState(checked);
  if (checked === undefined || address !== encodeState(next)) throw refused();
  if (address.length > SANDBOX_LIMITS.fragment) return { refused: "address" };
  return { state: checked };
}

/** The version of the address's format, written first, so a later format can read this one. */
const FORMAT = "1";

/**
 * Whether a state differs from the one before it in the text of its slots alone: the same
 * component with the same properties set to the same values, and the same tree in each slot, its
 * elements, their properties and their places, but for some text. A change of anything else in a
 * slot (a block added, moved or removed, an element's property) changes what the preview lays out,
 * as a property does.
 */
export function onlyTextChanged(previous: SandboxState | undefined, next: SandboxState): boolean {
  if (previous?.tag !== next.tag) return false;
  const names = Object.keys(previous.props);
  const slots = Object.keys(previous.slots);
  return (
    names.length === Object.keys(next.props).length &&
    names.every((name) => previous.props[name] === next.props[name]) &&
    slots.length === Object.keys(next.slots).length &&
    slots.every((slot) => sameShape(previous.slots[slot] ?? [], next.slots[slot] ?? [])) &&
    slots.some((slot) => !sameNodes(previous.slots[slot] ?? [], next.slots[slot] ?? []))
  );
}

const PROP_PREFIX = "prop.";
/** The default slot's text alone, as the address has written it since its first format. */
const SLOT_TEXT = "slot";
/** A slot's content as a tree: `content` for the default slot, `content.<name>` for a named one. */
const CONTENT = "content";

function contentKey(slot: string): string {
  return slot === "" ? CONTENT : `${CONTENT}.${slot}`;
}

function textOf(value: PropValue): string {
  return typeof value === "string" ? value : String(value);
}

/**
 * The state as the address's fragment (without its `#`): the format's version, the component, each
 * property set and each slot's content, so a link opens the sandbox exactly as it was shared, an
 * unset property included. The values are encoded as a query string encodes them. A default slot
 * of one text node alone is its text (`slot=`), as it always was; any other content is its tree in
 * a compact form (`writeCompactNodes`).
 */
export function encodeState(state: SandboxState): string {
  const params = new URLSearchParams([
    ["v", FORMAT],
    ["component", state.tag],
  ]);
  for (const [name, value] of Object.entries(state.props)) {
    params.append(`${PROP_PREFIX}${name}`, textOf(value));
  }
  for (const [slot, nodes] of Object.entries(state.slots)) {
    const [only] = nodes;
    if (slot === "" && nodes.length === 1 && typeof only === "string") {
      params.append(SLOT_TEXT, only);
    } else params.append(contentKey(slot), writeCompactNodes(nodes));
  }
  return params.toString();
}

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** A value of the address read as the control's kind, if it is one the control takes. */
function readValue(control: Control, text: string): PropValue | undefined {
  let value: unknown = text;
  if (control.kind === "boolean") value = text === "true" ? true : text === "false" ? false : null;
  else if (control.kind === "number") value = NUMBER.test(text) ? Number(text) : null;
  else if (control.kind === "choice" && !control.options.includes(text) && NUMBER.test(text)) {
    value = Number(text);
  }
  return fitsControl(control, value) ? value : undefined;
}

/** What the address gave: the state to show, and how many of its settings were not used. */
export interface DecodedState {
  readonly state: SandboxState;
  readonly dropped: number;
}

/**
 * The state an address's fragment names, read as untrusted text. A fragment that names only a
 * component (the catalogue's links) starts it as its example does; one in the format `encodeState`
 * writes is the state exactly. A fragment past its bound, of another format, or naming a component
 * the catalogue has not, is the fallback component's start; a setting given twice, for a property
 * the component has not or without a control, or with a value its control refuses, a slot's
 * content its editor does not take or that would take the content past its bounds, is left out,
 * and each left out is counted, so the page can say so.
 */
export function decodeState(
  fragment: string,
  catalogue: Catalogue,
  fallback: CatalogueEntry,
): DecodedState {
  const text = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (text === "") return { state: startState(fallback), dropped: 0 };
  if (text.length > SANDBOX_LIMITS.fragment) return { state: startState(fallback), dropped: 1 };
  const params = new URLSearchParams(text);
  const keys = [...params.keys()];
  const once = (key: string) => keys.filter((candidate) => candidate === key).length === 1;
  const tag = once("component") ? params.get("component") : null;
  const entry = tag === null ? undefined : entryOf(catalogue, tag);
  if (entry === undefined) return { state: startState(fallback), dropped: keys.length };
  if (keys.length === 1) return { state: startState(entry), dropped: 0 };
  if (!once("v") || params.get("v") !== FORMAT) {
    return { state: startState(entry), dropped: keys.length - 1 };
  }
  const props = emptyProps();
  let dropped = 0;
  let slots: SlotContent = Object.create(null) as SlotContent;
  for (const key of new Set(keys)) {
    if (key === "v" || key === "component") continue;
    const value = params.get(key) ?? "";
    const prop = key.startsWith(PROP_PREFIX)
      ? entry.props.find((candidate) => `${PROP_PREFIX}${candidate.name}` === key)
      : undefined;
    const read = prop === undefined ? undefined : readValue(prop.control, value);
    const content = readSlotSetting(entry, key, value);
    const withContent =
      content === undefined || Object.hasOwn(slots, content.slot)
        ? undefined
        : checkSlots({ ...slots, [content.slot]: content.nodes }, entry, catalogue);
    const count = keys.filter((candidate) => candidate === key).length;
    if (count === 1 && prop !== undefined && read !== undefined) props[prop.name] = read;
    else if (count === 1 && withContent !== undefined) slots = withContent;
    else dropped += count;
  }
  return { state: { tag: entry.tag, props, slots }, dropped };
}

/**
 * A setting of the address that names a slot's content, read as its slot and its nodes, still to
 * be checked: the default slot's text (`slot=`), or a slot's tree.
 */
function readSlotSetting(
  entry: CatalogueEntry,
  key: string,
  value: string,
): { readonly slot: string; readonly nodes: unknown } | undefined {
  // Read as text whatever the default slot takes: `checkSlots` refuses it where that is not text.
  if (key === SLOT_TEXT) return { slot: "", nodes: [value] };
  const slot = entry.slots.find((candidate) => contentKey(candidate.name) === key);
  return slot === undefined ? undefined : { slot: slot.name, nodes: readCompactNodes(value) };
}
