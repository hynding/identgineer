/**
 * The sandbox's catalogue: every component of the library with a control for each of its
 * properties, made at build time from the components package's `docs.json` (`catalogue-build.ts`)
 * and handed to the sandbox page and its preview frame as JSON. Both read it back with
 * `readCatalogue`, which keeps only what has the shape below, so a value either side acts on is
 * one the catalogue allows.
 */

/** What a control can set a property to. Text, a number, or on and off: never an object. */
export type PropValue = string | number | boolean;

/** What kind of address a text property is: a `link` the visitor would follow (`href`). */
export type UrlKind = "link";

/**
 * The pictures a property the element loads (`src`, `avatarSrc`) may be set to: sample pictures
 * the site ships in one folder for the sandbox, which alone is served so that the preview frame, in
 * its opaque origin, may load it (`Cross-Origin-Resource-Policy: cross-origin`). Nothing a visitor
 * types is ever loaded.
 */
export const SAMPLE_PICTURES: readonly string[] = [
  "/assets/sandbox/portrait-indigo.svg",
  "/assets/sandbox/portrait-teal.svg",
  "/assets/sandbox/portrait-amber.svg",
];

/** A control for text; `url` when the property is an address. */
export interface TextControl {
  readonly kind: "text";
  readonly url?: UrlKind;
  readonly default?: string;
}

export interface NumberControl {
  readonly kind: "number";
  readonly default?: number;
}

export interface BooleanControl {
  readonly kind: "boolean";
  readonly default?: boolean;
}

/**
 * One of a list of literal values; `optional` when the property may also be left unset, and
 * `pictures` when the options are the sample pictures, exactly.
 */
export interface ChoiceControl {
  readonly kind: "choice";
  readonly options: readonly (string | number)[];
  readonly optional: boolean;
  readonly pictures?: true;
  readonly default?: string | number;
}

export type Control = TextControl | NumberControl | BooleanControl | ChoiceControl;

/** A property the sandbox has a control for, and the attribute the frame sets it by. */
export interface ControlledProp {
  readonly name: string;
  readonly attribute: string;
  readonly description: string;
  readonly control: Control;
}

/** A property the sandbox cannot give a control, and why. */
export interface UncontrolledProp {
  readonly name: string;
  readonly reason: string;
}

export interface CatalogueEvent {
  readonly name: string;
  readonly detail: string;
}

/**
 * What a component's source says of its accessibility (role, keyboard, name, and what its author
 * supplies): the text of the reference pages, shown beside the preview.
 */
export interface AccessibilityNotes {
  readonly role: string;
  readonly keyboard: string;
  readonly name: string;
  readonly author: string;
}

/** What the sandbox starts a component with: its example's settings, where it has one. */
export interface StartState {
  readonly props: Readonly<Record<string, PropValue>>;
  readonly slot: string;
}

export interface CatalogueEntry {
  readonly tag: string;
  readonly summary: string;
  readonly group: string;
  readonly props: readonly ControlledProp[];
  readonly uncontrolled: readonly UncontrolledProp[];
  readonly events: readonly CatalogueEvent[];
  /** Whether it has a default slot, whose content the sandbox sets as text. */
  readonly defaultSlot: boolean;
  /** Its named slots, which a later task gives an editor. */
  readonly namedSlots: readonly string[];
  readonly start: StartState;
  /** Left out of the frame's catalogue, which has none of the text only the page shows. */
  readonly accessibility?: AccessibilityNotes;
}

export interface Catalogue {
  readonly components: readonly CatalogueEntry[];
}

/** The bounds of what the sandbox takes, in its state, its address and its messages. */
export const SANDBOX_LIMITS = {
  /** Characters of a text property's value. */
  text: 500,
  /** Characters of the default slot's text. */
  slot: 1_000,
  /** The largest magnitude of a number property. */
  number: 1_000_000_000,
  /** Characters of an event's detail as the frame describes it. */
  detail: 400,
  /** Characters of the address's fragment that are read at all. */
  fragment: 8_000,
  /** Properties set at once: more than any component has. */
  props: 64,
} as const;

const TAG = /^idg-[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A property's name: a JavaScript identifier of letters and digits, as Stencil's are. */
const PROP_NAME = /^[a-z][A-Za-z0-9]{0,63}$/;
const EVENT_NAME = /^[a-z][A-Za-z0-9-]{0,63}$/;
/**
 * An attribute the frame may set: lower-case words, never an event handler (`on…`) nor one that
 * styles, names a slot or upgrades the element (`style`, `slot`, `is`).
 */
const ATTRIBUTE = /^(?!on)[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const RESERVED_ATTRIBUTES: ReadonlySet<string> = new Set(["style", "slot", "is"]);

export function isSettableAttribute(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 64 &&
    ATTRIBUTE.test(value) &&
    !RESERVED_ATTRIBUTES.has(value)
  );
}
const SLOT_NAME = /^[a-z][a-z0-9-]{0,63}$/;
/** Text of the catalogue: descriptions and reasons, cut by the build to this length. */
const TEXT_LIMIT = 2_000;

type Source = Record<string, unknown>;

function isSource(value: unknown): value is Source {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown, limit = TEXT_LIMIT): value is string {
  return typeof value === "string" && value.length <= limit;
}

export function isPropName(value: unknown): value is string {
  return typeof value === "string" && PROP_NAME.test(value);
}

export function isTag(value: unknown): value is string {
  return typeof value === "string" && TAG.test(value);
}

function isOption(value: unknown): value is string | number {
  return (
    isText(value, SANDBOX_LIMITS.text) || (typeof value === "number" && Number.isFinite(value))
  );
}

/** Whether a value is one the control can be set to, by its kind and the control's bounds. */
export function fitsControl(control: Control, value: unknown): value is PropValue {
  switch (control.kind) {
    case "text":
      return (
        isText(value, SANDBOX_LIMITS.text) && (control.url === undefined || isAcceptedUrl(value))
      );
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        Math.abs(value) <= SANDBOX_LIMITS.number
      );
    case "boolean":
      return typeof value === "boolean";
    case "choice":
      return (
        (typeof value === "string" || typeof value === "number") && control.options.includes(value)
      );
  }
}

/**
 * The addresses a link may be given in the sandbox: `http:`, `https:` and relative ones (a path, a
 * query or a fragment); the frame follows none of them. Anything with another scheme
 * (`javascript:`, `data:`, `blob:`, `mailto:`), or that a browser would read as one once it drops the
 * tabs and line breaks a URL parser drops, or a protocol-relative `//host`, is refused.
 */
export function isAcceptedUrl(value: string): boolean {
  // The URL parser removes tabs and line breaks anywhere and controls and spaces at either end.
  const withoutBreaks = value.replace(/[\t\n\r]/g, "");
  // eslint-disable-next-line no-control-regex -- the characters a URL parser ignores
  const parsed = withoutBreaks.replace(/^[\u0000- ]+|[\u0000- ]+$/g, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(parsed)) return /^https?:/i.test(parsed);
  return !/^[\\/]{2}/.test(parsed);
}

function readControl(source: unknown): Control | undefined {
  if (!isSource(source)) return undefined;
  switch (source.kind) {
    case "text": {
      const { url } = source;
      if (url !== undefined && url !== "link") return undefined;
      const control: TextControl = { kind: "text", ...(url === undefined ? {} : { url }) };
      if (source.default === undefined) return control;
      return fitsControl(control, source.default)
        ? { ...control, default: source.default as string }
        : undefined;
    }
    case "number":
    case "boolean": {
      const control = { kind: source.kind } as NumberControl | BooleanControl;
      if (source.default === undefined) return control;
      return fitsControl(control, source.default)
        ? ({ ...control, default: source.default } as Control)
        : undefined;
    }
    case "choice": {
      const { options, optional, pictures } = source;
      if (!Array.isArray(options) || options.length === 0 || !options.every(isOption))
        return undefined;
      if (typeof optional !== "boolean") return undefined;
      if (pictures !== undefined && pictures !== true) return undefined;
      const samples =
        options.length === SAMPLE_PICTURES.length &&
        options.every((option, index) => option === SAMPLE_PICTURES[index]);
      if (pictures === true && !samples) return undefined;
      const control: ChoiceControl = {
        kind: "choice",
        options,
        optional,
        ...(pictures === true ? { pictures } : {}),
      };
      if (source.default === undefined) return control;
      const fallback: unknown = source.default;
      return isOption(fallback) && fitsControl(control, fallback)
        ? { ...control, default: fallback }
        : undefined;
    }
    default:
      return undefined;
  }
}

function readList<T>(value: unknown, read: (entry: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: T[] = [];
  for (const entry of value) {
    const item = read(entry);
    if (item === undefined) return undefined;
    result.push(item);
  }
  return result;
}

function readStart(source: unknown, props: readonly ControlledProp[]): StartState | undefined {
  if (!isSource(source) || !isSource(source.props) || !isText(source.slot, SANDBOX_LIMITS.slot)) {
    return undefined;
  }
  const values: Record<string, PropValue> = Object.create(null) as Record<string, PropValue>;
  for (const [name, value] of Object.entries(source.props)) {
    const prop = props.find((candidate) => candidate.name === name);
    if (prop === undefined || !fitsControl(prop.control, value)) return undefined;
    values[name] = value;
  }
  return { props: values, slot: source.slot };
}

function readAccessibility(source: unknown): AccessibilityNotes | undefined {
  if (!isSource(source)) return undefined;
  const { role, keyboard, name, author } = source;
  return isText(role) && isText(keyboard) && isText(name) && isText(author)
    ? { role, keyboard, name, author }
    : undefined;
}

function readEntry(source: unknown): CatalogueEntry | undefined {
  if (!isSource(source) || !isTag(source.tag)) return undefined;
  const { summary, group, defaultSlot } = source;
  if (!isText(summary) || !isText(group) || typeof defaultSlot !== "boolean") return undefined;
  const props = readList(source.props, (entry): ControlledProp | undefined => {
    if (!isSource(entry) || !isPropName(entry.name) || !isText(entry.description)) return undefined;
    if (!isSettableAttribute(entry.attribute)) return undefined;
    const control = readControl(entry.control);
    return (
      control && {
        name: entry.name,
        attribute: entry.attribute,
        description: entry.description,
        control,
      }
    );
  });
  const uncontrolled = readList(source.uncontrolled, (entry): UncontrolledProp | undefined =>
    isSource(entry) && isPropName(entry.name) && isText(entry.reason)
      ? { name: entry.name, reason: entry.reason }
      : undefined,
  );
  const events = readList(source.events, (entry): CatalogueEvent | undefined =>
    isSource(entry) &&
    typeof entry.name === "string" &&
    EVENT_NAME.test(entry.name) &&
    isText(entry.detail)
      ? { name: entry.name, detail: entry.detail }
      : undefined,
  );
  const namedSlots = readList(source.namedSlots, (entry) =>
    typeof entry === "string" && SLOT_NAME.test(entry) ? entry : undefined,
  );
  if (!props || !uncontrolled || !events || !namedSlots) return undefined;
  const names = [...props, ...uncontrolled].map((prop) => prop.name);
  if (new Set(names).size !== names.length || props.length > SANDBOX_LIMITS.props) return undefined;
  const start = readStart(source.start, props);
  if (!start) return undefined;
  const accessibility =
    source.accessibility === undefined ? undefined : readAccessibility(source.accessibility);
  if (source.accessibility !== undefined && accessibility === undefined) return undefined;
  return {
    tag: source.tag,
    summary,
    group,
    props,
    uncontrolled,
    events,
    defaultSlot,
    namedSlots,
    start,
    ...(accessibility === undefined ? {} : { accessibility }),
  };
}

/**
 * The catalogue a page was given, as JSON, or none when it is not one: every component, property,
 * control and value is checked for its shape and bounds, and a tag that appears twice refuses the
 * whole. The page then draws no workbench rather than one built on a value it cannot trust.
 */
export function readCatalogue(json: string): Catalogue | undefined {
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!isSource(input)) return undefined;
  const components = readList(input.components, readEntry);
  if (!components || components.length === 0) return undefined;
  const tags = new Set(components.map((entry) => entry.tag));
  return tags.size === components.length ? { components } : undefined;
}

/** The entry of a tag, if the catalogue has it. */
export function entryOf(catalogue: Catalogue, tag: string): CatalogueEntry | undefined {
  return catalogue.components.find((entry) => entry.tag === tag);
}
