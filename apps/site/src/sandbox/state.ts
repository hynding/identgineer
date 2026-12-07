import {
  SANDBOX_LIMITS,
  entryOf,
  fitsControl,
  type Catalogue,
  type CatalogueEntry,
  type Control,
  type PropValue,
} from "./catalogue.ts";

/** What the preview shows: a component, the properties set on it and its default slot's text. */
export interface SandboxState {
  readonly tag: string;
  readonly props: Readonly<Record<string, PropValue>>;
  readonly slot: string;
}

/** A map with no prototype, so no name a visitor or a message gives can reach `Object.prototype`. */
function emptyProps(): Record<string, PropValue> {
  return Object.create(null) as Record<string, PropValue>;
}

/** The state a component starts in: its example's settings. */
export function startState(entry: CatalogueEntry): SandboxState {
  const props = emptyProps();
  for (const [name, value] of Object.entries(entry.start.props)) props[name] = value;
  return { tag: entry.tag, props, slot: entry.start.slot };
}

/**
 * A state as untrusted data (a message, a value from the page's controls) checked against the
 * catalogue: a known component, an own property for each name, every name a property with a
 * control, every value one that control takes, the slot's text within its bound and only where the
 * component has a default slot. Anything else refuses the whole.
 */
export function checkState(input: unknown, catalogue: Catalogue): SandboxState | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const { tag, props, slot } = input as Record<string, unknown>;
  const entry = typeof tag === "string" ? entryOf(catalogue, tag) : undefined;
  if (entry === undefined || typeof slot !== "string" || slot.length > SANDBOX_LIMITS.slot) {
    return undefined;
  }
  if (slot !== "" && !entry.defaultSlot) return undefined;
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
  return { tag: entry.tag, props: checked, slot };
}

/** An edit from one of the page's controls, with the component whose control made it. */
export type StateEdit =
  | {
      readonly tag: string;
      readonly kind: "prop";
      readonly name: string;
      readonly value: PropValue | undefined;
    }
  | { readonly tag: string; readonly kind: "slot"; readonly text: string };

/**
 * The state after an edit from a control, or undefined when the edit is from a control of a
 * component no longer open (fired before the page drew the one opened since) and is dropped. The
 * controls take only values the catalogue does, so a state it refuses is a mistake in the page,
 * and throws rather than reach the address or the frame.
 */
export function editState(
  current: SandboxState | undefined,
  edit: StateEdit,
  catalogue: Catalogue,
): SandboxState | undefined {
  if (current?.tag !== edit.tag) return undefined;
  let next: SandboxState;
  if (edit.kind === "slot") {
    next = { ...current, slot: edit.text.slice(0, SANDBOX_LIMITS.slot) };
  } else {
    const props = emptyProps();
    for (const [name, value] of Object.entries(current.props)) {
      if (name !== edit.name) props[name] = value;
    }
    if (edit.value !== undefined) props[edit.name] = edit.value;
    next = { ...current, props };
  }
  const checked = checkState(next, catalogue);
  if (checked === undefined || encodeState(checked) !== encodeState(next)) {
    throw new Error(`An edit of ${edit.tag} made a state the catalogue refuses`);
  }
  return checked;
}

/** The version of the address's format, written first, so a later format can read this one. */
const FORMAT = "1";

/**
 * Whether a state differs from the one before it in the slot's text alone: the same component with
 * the same properties set to the same values.
 */
export function onlyTextChanged(previous: SandboxState | undefined, next: SandboxState): boolean {
  if (previous?.tag !== next.tag || previous.slot === next.slot) return false;
  const names = Object.keys(previous.props);
  return (
    names.length === Object.keys(next.props).length &&
    names.every((name) => previous.props[name] === next.props[name])
  );
}

const PROP_PREFIX = "prop.";

function textOf(value: PropValue): string {
  return typeof value === "string" ? value : String(value);
}

/**
 * The state as the address's fragment (without its `#`): the format's version, the component, each
 * property set and the slot's text, so a link opens the sandbox exactly as it was shared, an
 * unset property included. The values are encoded as a query string encodes them.
 */
export function encodeState(state: SandboxState): string {
  const params = new URLSearchParams([
    ["v", FORMAT],
    ["component", state.tag],
  ]);
  for (const [name, value] of Object.entries(state.props)) {
    params.append(`${PROP_PREFIX}${name}`, textOf(value));
  }
  if (state.slot !== "") params.append("slot", state.slot);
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
 * the component has not or without a control, or with a value its control refuses, is left out,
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
  let slot = "";
  for (const key of new Set(keys)) {
    if (key === "v" || key === "component") continue;
    const value = params.get(key) ?? "";
    const prop = key.startsWith(PROP_PREFIX)
      ? entry.props.find((candidate) => `${PROP_PREFIX}${candidate.name}` === key)
      : undefined;
    const read = prop === undefined ? undefined : readValue(prop.control, value);
    const takesSlot = key === "slot" && entry.defaultSlot && value.length <= SANDBOX_LIMITS.slot;
    const count = keys.filter((candidate) => candidate === key).length;
    if (count === 1 && prop !== undefined && read !== undefined) props[prop.name] = read;
    else if (count === 1 && takesSlot) slot = value;
    else dropped += count;
  }
  return { state: { tag: entry.tag, props, slot }, dropped };
}
