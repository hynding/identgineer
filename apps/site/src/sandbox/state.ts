import type { StateKey } from "@identgineer/variations";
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
import {
  checkVariation,
  isVariationValue,
  isWidth,
  parseWidth,
  type PreviewVariation,
} from "./preview-look.ts";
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
import { VARIATION_KEYS } from "./variation-root.ts";

/**
 * How the preview is seen, apart from the component: each axis and the scheme it sets itself (one
 * left out follows the page), and its width in CSS pixels (left out, it fits the stage). Nothing
 * is set until a visitor sets it, and what is not set has no name here, so a state that sets
 * nothing is the same whether it is made or read.
 */
export interface PreviewLook {
  readonly variation?: PreviewVariation;
  readonly width?: number;
  /**
   * Set only while the preview is compared with a second look, drawn in a second frame: the axes
   * and scheme that look sets itself (one left out follows the page). The width is the first look's.
   */
  readonly compare?: CompareLook;
}

/** The second look of the compare view: a variation alone, named only where an axis is set. */
export interface CompareLook {
  readonly variation?: PreviewVariation;
}

/** Which of the compare view's two frames: the first is the preview's own, always there. */
export type FrameSide = "first" | "second";

/**
 * What the preview shows: a component, the properties set on it and its slots' content, and its
 * look; and whether the token inspector at the end of the page is open, which is how the page is seen,
 * not what the preview draws, and is left out of what the frame is sent.
 */
export interface SandboxState extends PreviewLook {
  readonly tag: string;
  readonly props: Readonly<Record<string, PropValue>>;
  readonly slots: SlotContent;
  /** Set only while the inspector is open: a state that does not have it has no name for it. */
  readonly inspect?: true;
}

/** A variation with a name only where it sets an axis. */
function variationOf(variation: PreviewVariation | undefined): { variation?: PreviewVariation } {
  return variation === undefined || Object.keys(variation).length === 0 ? {} : { variation };
}

/** A look from its parts, with a name only for what is set. */
function lookOf(
  variation: PreviewVariation | undefined,
  width: number | undefined,
  compare?: CompareLook,
): PreviewLook {
  return {
    ...variationOf(variation),
    ...(width === undefined ? {} : { width }),
    ...(compare === undefined ? {} : { compare: variationOf(compare.variation) }),
  };
}

/** The look of a state, the compare view with it. */
function lookOfState(state: PreviewLook): PreviewLook {
  return lookOf(state.variation, state.width, state.compare);
}

/** The state without its look: what the frame is sent, which draws the component alone. */
export function withoutLook({ tag, props, slots }: SandboxState): SandboxState {
  return { tag, props, slots };
}

/**
 * A state with the look of another: the preview keeps how it is seen when a visitor turns to
 * another component, as the width of a window is not the component's.
 */
export function withLookOf(state: SandboxState, from: SandboxState | undefined): SandboxState {
  return withInspectOf({ ...withoutLook(state), ...lookOfState(from ?? {}) }, from);
}

/**
 * What one frame of the compare view draws: the component and the look it is seen in, which for
 * the second frame is the second look with the shared width; nothing for the second frame while
 * the preview is not compared. A frame is never sent the other's look.
 */
export function frameState(state: SandboxState, side: FrameSide): SandboxState | undefined {
  if (side === "first") return { ...withoutLook(state), ...lookOf(state.variation, state.width) };
  if (state.compare === undefined) return undefined;
  return { ...withoutLook(state), ...lookOf(state.compare.variation, state.width) };
}

/** A state open in the inspector as another is: it is the visitor's way of seeing the page, not the component's. */
export function withInspectOf(state: SandboxState, from: SandboxState | undefined): SandboxState {
  return from?.inspect === true ? { ...state, inspect: true } : state;
}

/**
 * Whether two states differ in whether the inspector is open and in nothing else: the page keeps
 * the address but has nothing to tell the frame, whose preview and look are as they were, so it
 * is neither drawn nor measured again, which could move the stage above the inspector.
 */
export function onlyInspectChanged(
  previous: SandboxState | undefined,
  next: SandboxState,
): boolean {
  return (
    previous !== undefined &&
    previous.inspect !== next.inspect &&
    encodeState(withInspect(previous, false)) === encodeState(withInspect(next, false))
  );
}

/** The state with the inspector open or closed, nothing else changed. */
function withInspect(state: SandboxState, open: boolean): SandboxState {
  const closed = { ...withoutLook(state), ...lookOfState(state) };
  return open ? { ...closed, inspect: true } : closed;
}

/** A state's look as untrusted data, or none where a name of it is not one it may have. */
function checkLook(variation: unknown, width: unknown, compare: unknown): PreviewLook | undefined {
  const checked = variation === undefined ? {} : checkVariation(variation);
  const second = compare === undefined ? undefined : checkCompare(compare);
  if (checked === undefined || (width !== undefined && !isWidth(width))) return undefined;
  if (compare !== undefined && second === undefined) return undefined;
  return lookOf(checked, width, second);
}

/** The compare view's second look as untrusted data: an object of a variation alone, or none. */
function checkCompare(input: unknown): CompareLook | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const names = Object.keys(input);
  if (!names.every((name) => name === "variation")) return undefined;
  const { variation } = input as Record<string, unknown>;
  const checked = variation === undefined ? {} : checkVariation(variation);
  return checked === undefined ? undefined : variationOf(checked);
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
 * (`checkSlots`), and its look (variation and width), if it has one, one the preview may have.
 * Anything else refuses the whole.
 */
export function checkState(input: unknown, catalogue: Catalogue): SandboxState | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const { tag, props, slots, variation, width, compare, inspect } = input as Record<
    string,
    unknown
  >;
  const entry = typeof tag === "string" ? entryOf(catalogue, tag) : undefined;
  if (entry === undefined) return undefined;
  const content = checkSlots(slots, entry, catalogue);
  if (content === undefined) return undefined;
  const look = checkLook(variation, width, compare);
  if (look === undefined || (inspect !== undefined && inspect !== true)) return undefined;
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
  return {
    tag: entry.tag,
    props: checked,
    slots: content,
    ...look,
    ...(inspect === true ? { inspect } : {}),
  };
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
    }
  | {
      readonly tag: string;
      readonly drawnIn: number;
      readonly kind: "variation";
      readonly key: StateKey;
      /** A value of the registry, or undefined for the axis to follow the page. */
      readonly value: string | undefined;
      /** Set for an axis of the compare view's second look, rather than the preview's own. */
      readonly second?: true;
    }
  | {
      readonly tag: string;
      readonly drawnIn: number;
      readonly kind: "follow";
      readonly second?: true;
    }
  | {
      readonly tag: string;
      readonly drawnIn: number;
      /** The compare view turned on (the second look kept if it has one) or off (forgotten). */
      readonly kind: "compare";
      readonly on: boolean;
    }
  | {
      readonly tag: string;
      readonly drawnIn: number;
      readonly kind: "width";
      /** A whole number of pixels in range, or undefined for the preview to fit the stage. */
      readonly value: number | undefined;
    }
  | {
      readonly tag: string;
      readonly drawnIn: number;
      /**
       * A text typed for the width that is no width. It changes nothing in the state; it is an edit
       * so that it is made, or dropped as gone, by the same rule as every other, and the page keeps
       * the text as a draft only when it is made.
       */
      readonly kind: "width-refused";
      readonly text: string;
    }
  | {
      readonly tag: string;
      readonly drawnIn: number;
      readonly kind: "inspect";
      readonly open: boolean;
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
  if (edit.kind !== "content") return [];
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
  } else if (edit.kind === "prop") {
    const props = emptyProps();
    for (const [name, value] of Object.entries(current.props)) {
      if (name !== edit.name) props[name] = value;
    }
    if (edit.value !== undefined) props[edit.name] = edit.value;
    next = { ...current, props };
  } else if (edit.kind === "width-refused") {
    return { state: current };
  } else if (edit.kind === "inspect") {
    next = withInspect(current, edit.open);
  } else if (edit.kind === "compare") {
    const look = lookOf(
      current.variation,
      current.width,
      edit.on ? (current.compare ?? {}) : undefined,
    );
    next = withInspectOf({ ...withoutLook(current), ...look }, current);
  } else {
    // An edit of the second look from a control drawn while the preview was compared, made once it no longer is.
    if ("second" in edit && current.compare === undefined) return { refused: "gone" };
    next = withInspectOf({ ...withoutLook(current), ...lookAfter(current, edit) }, current);
  }
  const checked = checkState(next, catalogue);
  const address = checked === undefined ? undefined : encodeState(checked);
  if (checked === undefined || address !== encodeState(next)) throw refused();
  if (address.length > SANDBOX_LIMITS.fragment) return { refused: "address" };
  return { state: checked };
}

/** The look a state has after an edit of it, from the one it has. */
function lookAfter(
  current: SandboxState,
  edit: Extract<StateEdit, { readonly kind: "variation" | "follow" | "width" }>,
): PreviewLook {
  const { variation, width, compare } = current;
  if (edit.kind === "width") return lookOf(variation, edit.value, compare);
  const second = "second" in edit;
  const before = second ? compare?.variation : variation;
  let after: PreviewVariation | undefined;
  if (edit.kind === "variation") {
    const kept = Object.entries(before ?? {}).filter(([key]) => key !== edit.key);
    const set = edit.value === undefined ? kept : [...kept, [edit.key, edit.value]];
    after = Object.fromEntries(set) as PreviewVariation;
  }
  return second ? lookOf(variation, width, { variation: after }) : lookOf(after, width, compare);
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
    sameLook(previous, next) &&
    names.length === Object.keys(next.props).length &&
    names.every((name) => previous.props[name] === next.props[name]) &&
    slots.length === Object.keys(next.slots).length &&
    slots.every((slot) => sameShape(previous.slots[slot] ?? [], next.slots[slot] ?? [])) &&
    slots.some((slot) => !sameNodes(previous.slots[slot] ?? [], next.slots[slot] ?? []))
  );
}

/** Whether two states are seen the same: the same width and the same axes set to the same values. */
function sameLook(previous: PreviewLook, next: PreviewLook): boolean {
  return (
    previous.width === next.width &&
    VARIATION_KEYS.every((key) => previous.variation?.[key] === next.variation?.[key])
  );
}

const PROP_PREFIX = "prop.";
/** A setting of the preview's look: `preview.<axis or scheme>`, and `preview.width`. */
const LOOK_PREFIX = "preview.";
const WIDTH_KEY = `${LOOK_PREFIX}width`;
/** Whether the preview is compared with a second look: `compare=1`, and nothing where it is not. */
const COMPARE_KEY = "compare";
/** An axis of the second look: `compare.<axis or scheme>`, read only where `compare=1` is. */
const COMPARE_PREFIX = `${COMPARE_KEY}.`;
/** Whether the token inspector is open: `inspect=1`, and nothing at all where it is closed. */
const INSPECT_KEY = "inspect";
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
 * a compact form (`writeCompactNodes`). The look follows, only where it is set: each axis the
 * preview sets itself, in the registry's order, then its width.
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
  for (const key of VARIATION_KEYS) {
    const value = state.variation?.[key];
    if (value !== undefined) params.append(`${LOOK_PREFIX}${key}`, value);
  }
  if (state.width !== undefined) params.append(WIDTH_KEY, String(state.width));
  if (state.compare !== undefined) {
    params.append(COMPARE_KEY, "1");
    for (const key of VARIATION_KEYS) {
      const value = state.compare.variation?.[key];
      if (value !== undefined) params.append(`${COMPARE_PREFIX}${key}`, value);
    }
  }
  if (state.inspect === true) params.append(INSPECT_KEY, "1");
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
  let look: PreviewLook = {};
  let inspect = false;
  let compared = false;
  // The second look's axes, kept only where the address compares, and counted where it does not.
  let second: PreviewVariation = {};
  let secondCount = 0;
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
    const withLook = readLookSetting(look, key, value);
    const withSecond = readCompareSetting(second, key, value);
    const count = keys.filter((candidate) => candidate === key).length;
    if (count === 1 && prop !== undefined && read !== undefined) props[prop.name] = read;
    else if (count === 1 && withContent !== undefined) slots = withContent;
    else if (count === 1 && withLook !== undefined) look = withLook;
    else if (count === 1 && key === INSPECT_KEY && value === "1") inspect = true;
    else if (count === 1 && key === COMPARE_KEY && value === "1") compared = true;
    else if (count === 1 && withSecond !== undefined) {
      second = withSecond;
      secondCount += 1;
    } else dropped += count;
  }
  if (!compared) dropped += secondCount;
  return {
    state: {
      tag: entry.tag,
      props,
      slots,
      ...lookOf(look.variation, look.width, compared ? { variation: second } : undefined),
      ...(inspect ? { inspect } : {}),
    },
    dropped,
  };
}

/**
 * A setting of the address that names the preview's look, read as the look with it set, or none
 * where the name is not one of it, or its value not one the registry has for the axis or a width.
 */
function readLookSetting(look: PreviewLook, key: string, value: string): PreviewLook | undefined {
  if (key === WIDTH_KEY) {
    const width = parseWidth(value);
    return width === undefined ? undefined : lookOf(look.variation, width);
  }
  const axis = VARIATION_KEYS.find((candidate) => `${LOOK_PREFIX}${candidate}` === key);
  if (axis === undefined || !isVariationValue(axis, value)) return undefined;
  return lookOf({ ...look.variation, [axis]: value }, look.width);
}

/**
 * A setting of the address that names an axis of the second look, read as that look with it set, or
 * none where the name is not one of it, or its value not one the registry has for the axis.
 */
function readCompareSetting(
  variation: PreviewVariation,
  key: string,
  value: string,
): PreviewVariation | undefined {
  const axis = VARIATION_KEYS.find((candidate) => `${COMPARE_PREFIX}${candidate}` === key);
  if (axis === undefined || !isVariationValue(axis, value)) return undefined;
  return { ...variation, [axis]: value };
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
