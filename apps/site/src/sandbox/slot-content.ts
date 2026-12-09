import {
  entryOf,
  fitsControl,
  isWellFormed,
  type Catalogue,
  type CatalogueEntry,
  type ControlledProp,
  type PropValue,
  type SlotContentKind,
} from "./catalogue.ts";

/**
 * What a visitor puts in a component's slots in the sandbox: a small tree of data, never markup.
 * A node is text, or an element of a short allowlist (`ELEMENTS`) with the properties its own
 * component's controls take and children of the kinds the element takes. Which nodes a slot takes
 * is the kind of content the catalogue gives it (`SLOT_CONTENT`): a label takes text and inline
 * elements, a body paragraphs, lists and a few components, an accordion its items alone. The page
 * builds the tree through its editor, the address carries it, the page sends it to the frame, and
 * each reads it back with `checkSlots`, the one check of what the tree may hold, against the
 * catalogue.
 */

/** A text node's place in a list of what a slot or an element takes. */
export const TEXT = "#text";

/** An element of the tree: its tag, the properties set on it by name and its children. */
export interface SlotElement {
  readonly tag: string;
  readonly props: Readonly<Record<string, PropValue>>;
  readonly children: readonly SlotNode[];
}

export type SlotNode = string | SlotElement;

/** The content of each slot that has any, by the slot's name, the default slot's being `""`. */
export type SlotContent = Readonly<Record<string, readonly SlotNode[]>>;

/** The bounds of a component's slot content, all its slots together. */
export const CONTENT_LIMITS = {
  /** Elements inside one another, a slot's own nodes being the first level. */
  depth: 4,
  /** Nodes, text and elements, in all the slots. */
  nodes: 64,
  /** Characters of one text node: the default slot's text took as many before it was a tree. */
  text: 1_000,
  /** Characters of every text node and every property's value, together. */
  characters: 2_000,
} as const;

const INLINE = ["strong", "em", "code", "span", "br"] as const;
const LABEL = [TEXT, ...INLINE] as const;

/**
 * The nodes each kind of slot content takes: text and the inline elements for a label, those and
 * paragraphs, lists and a few components that a body holds, and for a slot meant for particular
 * components, those alone.
 */
export const SLOT_CONTENT: Readonly<Record<SlotContentKind, readonly string[]>> = {
  label: LABEL,
  flow: [...LABEL, "p", "ul", "ol", "idg-icon", "idg-badge", "idg-button", "idg-link"],
  link: [...LABEL, "idg-link"],
  actions: ["idg-button", "idg-link"],
  icon: ["idg-icon"],
  trigger: ["idg-button"],
  "accordion-items": ["idg-accordion-item"],
  "menu-items": ["idg-menu-item"],
  radios: ["idg-radio"],
  "breadcrumb-items": ["idg-breadcrumb-item"],
  avatars: ["idg-avatar"],
};

/**
 * Every element the tree may hold, with the nodes it takes as children. An element of the library
 * (`idg-`) takes the properties its catalogue entry has controls for; any other takes none.
 */
export const ELEMENTS: Readonly<Record<string, readonly string[]>> = {
  strong: LABEL,
  em: LABEL,
  code: LABEL,
  span: LABEL,
  br: [],
  p: [...LABEL, "idg-link", "idg-badge", "idg-icon"],
  ul: ["li"],
  ol: ["li"],
  li: [...LABEL, "idg-link"],
  "idg-icon": [],
  "idg-badge": LABEL,
  "idg-button": LABEL,
  "idg-link": LABEL,
  "idg-accordion-item": SLOT_CONTENT.flow,
  "idg-menu-item": LABEL,
  "idg-radio": LABEL,
  "idg-breadcrumb-item": LABEL,
  "idg-avatar": [],
};

/**
 * Attributes no element of the tree is ever given, whatever a catalogue says: the slot is the
 * frame's to assign, and the rest style, identify, upgrade or script an element, or hold a
 * document.
 */
const FORBIDDEN_ATTRIBUTES: ReadonlySet<string> = new Set([
  "slot",
  "style",
  "is",
  "id",
  "class",
  "srcdoc",
]);

function isForbidden(attribute: string): boolean {
  return FORBIDDEN_ATTRIBUTES.has(attribute) || attribute.startsWith("on");
}

/** Whether an element of the tree is one of the library's components, which take properties. */
export function isComponentTag(tag: string): boolean {
  return tag.startsWith("idg-");
}

/** The properties an element of the tree may be given: its component's controlled ones. */
export function propsOfElement(tag: string, catalogue: Catalogue): readonly ControlledProp[] {
  if (!isComponentTag(tag)) return [];
  const entry = entryOf(catalogue, tag);
  return entry === undefined ? [] : entry.props.filter((prop) => !isForbidden(prop.attribute));
}

/** What is left of the bounds as a tree is read. */
interface Budget {
  nodes: number;
  characters: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A map with no prototype, so no name in the input can reach `Object.prototype`. */
function emptyRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function checkProps(
  input: unknown,
  tag: string,
  catalogue: Catalogue,
  budget: Budget,
): Record<string, PropValue> | undefined {
  if (!isRecord(input)) return undefined;
  const allowed = propsOfElement(tag, catalogue);
  const props = emptyRecord<PropValue>();
  for (const name of Object.keys(input)) {
    const prop = allowed.find((candidate) => candidate.name === name);
    const value = input[name];
    if (prop === undefined || !fitsControl(prop.control, value)) return undefined;
    budget.characters -= String(value).length;
    if (budget.characters < 0) return undefined;
    props[name] = value;
  }
  return props;
}

const ELEMENT_KEYS = ["children", "props", "tag"];

function checkNode(
  input: unknown,
  takes: readonly string[],
  depth: number,
  catalogue: Catalogue,
  budget: Budget,
): SlotNode | undefined {
  budget.nodes -= 1;
  if (budget.nodes < 0) return undefined;
  if (typeof input === "string") {
    budget.characters -= input.length;
    return takes.includes(TEXT) &&
      input.length <= CONTENT_LIMITS.text &&
      budget.characters >= 0 &&
      isWellFormed(input)
      ? input
      : undefined;
  }
  if (!isRecord(input)) return undefined;
  const keys = Object.keys(input).sort();
  if (keys.length !== ELEMENT_KEYS.length || keys.some((key, i) => key !== ELEMENT_KEYS[i])) {
    return undefined;
  }
  const { tag } = input;
  if (typeof tag !== "string" || tag === TEXT || !takes.includes(tag)) return undefined;
  const children = ELEMENTS[tag];
  if (children === undefined || depth >= CONTENT_LIMITS.depth) return undefined;
  if (isComponentTag(tag) && entryOf(catalogue, tag) === undefined) return undefined;
  const props = checkProps(input.props, tag, catalogue, budget);
  const nodes = props && checkNodes(input.children, children, depth + 1, catalogue, budget);
  return props && nodes && { tag, props, children: nodes };
}

function checkNodes(
  input: unknown,
  takes: readonly string[],
  depth: number,
  catalogue: Catalogue,
  budget: Budget,
): SlotNode[] | undefined {
  // Each entry spends the node budget as it is read, so a list of a million entries stops being
  // walked at the first one too many.
  if (!Array.isArray(input)) return undefined;
  const nodes: SlotNode[] = [];
  for (const entry of input as unknown[]) {
    const node = checkNode(entry, takes, depth, catalogue, budget);
    if (node === undefined) return undefined;
    nodes.push(node);
  }
  return nodes;
}

/**
 * The slots' content as untrusted data (a message, the address, the page's own edits) checked
 * against the catalogue: each name a slot of the component with an editor, each slot's list not
 * empty and of the nodes its kind takes, each element's children of the nodes it takes, its
 * properties its component's controls with values they take, and the whole within the bounds.
 * Anything else refuses the whole. What it returns is new, and in the catalogue's order of slots.
 */
export function checkSlots(
  input: unknown,
  entry: CatalogueEntry,
  catalogue: Catalogue,
): SlotContent | undefined {
  if (!isRecord(input)) return undefined;
  const names = Object.keys(input);
  const budget: Budget = { nodes: CONTENT_LIMITS.nodes, characters: CONTENT_LIMITS.characters };
  const checked = emptyRecord<readonly SlotNode[]>();
  for (const slot of entry.slots) {
    if (!names.includes(slot.name)) continue;
    if (slot.content === undefined) return undefined;
    const list = input[slot.name];
    if (!Array.isArray(list) || list.length === 0) return undefined;
    const nodes = checkNodes(list, SLOT_CONTENT[slot.content], 0, catalogue, budget);
    if (nodes === undefined) return undefined;
    checked[slot.name] = nodes;
  }
  return Object.keys(checked).length === names.length ? checked : undefined;
}

/** Whether two lists of nodes are the same tree but for the text in it. */
export function sameShape(before: readonly SlotNode[], after: readonly SlotNode[]): boolean {
  return (
    before.length === after.length &&
    before.every((node, index) => {
      const other = after[index];
      if (other === undefined) return false;
      if (typeof node === "string" || typeof other === "string") {
        return typeof node === "string" && typeof other === "string";
      }
      return (
        node.tag === other.tag &&
        sameProps(node.props, other.props) &&
        sameShape(node.children, other.children)
      );
    })
  );
}

function sameProps(
  before: Readonly<Record<string, PropValue>>,
  after: Readonly<Record<string, PropValue>>,
): boolean {
  const names = Object.keys(before);
  return (
    names.length === Object.keys(after).length &&
    names.every((name) => Object.hasOwn(after, name) && before[name] === after[name])
  );
}

/** Whether two lists of nodes are the same tree, text and all. */
export function sameNodes(before: readonly SlotNode[], after: readonly SlotNode[]): boolean {
  return (
    sameShape(before, after) &&
    before.every((node, index) => {
      const other = after[index];
      return typeof node === "string"
        ? node === other
        : typeof other !== "string" &&
            other !== undefined &&
            sameNodes(node.children, other.children);
    })
  );
}

/** One of the bounds of slots' content (`CONTENT_LIMITS`). */
export type ContentBound = keyof typeof CONTENT_LIMITS;

/** How big slots' content is, whether it is within the bounds, and the first it passes if not. */
export function contentSize(slots: SlotContent): {
  readonly nodes: number;
  readonly characters: number;
  readonly within: boolean;
  readonly over: ContentBound | undefined;
} {
  let nodes = 0;
  let characters = 0;
  let longest = 0;
  let deepest = 0;
  const visit = (list: readonly SlotNode[], depth: number) => {
    for (const node of list) {
      nodes += 1;
      if (typeof node === "string") {
        characters += node.length;
        longest = Math.max(longest, node.length);
        continue;
      }
      deepest = Math.max(deepest, depth + 1);
      for (const value of Object.values(node.props)) characters += String(value).length;
      visit(node.children, depth + 1);
    }
  };
  for (const list of Object.values(slots)) visit(list, 0);
  const over: ContentBound | undefined =
    nodes > CONTENT_LIMITS.nodes
      ? "nodes"
      : longest > CONTENT_LIMITS.text
        ? "text"
        : characters > CONTENT_LIMITS.characters
          ? "characters"
          : deepest > CONTENT_LIMITS.depth
            ? "depth"
            : undefined;
  return { nodes, characters, within: over === undefined, over };
}

/**
 * The address's compact form of a slot's nodes, as JSON: text as itself, an element as a list of
 * its tag, its properties when it has any, and its children, so `["strong","Hi"]` and
 * `["idg-badge",{"variant":"success"},"New"]`.
 */
export function writeCompactNodes(nodes: readonly SlotNode[]): string {
  const compact = (node: SlotNode): unknown =>
    typeof node === "string"
      ? node
      : [
          node.tag,
          ...(Object.keys(node.props).length === 0 ? [] : [{ ...node.props }]),
          ...node.children.map(compact),
        ];
  return JSON.stringify(nodes.map(compact));
}

/**
 * A slot's nodes from the address's compact form, as untrusted data still to be checked
 * (`checkSlots`), or undefined when it is not that form: not JSON, or nested or long past what any
 * slot takes, which is refused before it is walked further.
 */
export function readCompactNodes(text: string): unknown {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return undefined;
  }
  const expand = (value: unknown, depth: number): unknown => {
    if (typeof value === "string") return value;
    if (!Array.isArray(value) || depth >= CONTENT_LIMITS.depth) return undefined;
    const [tag, ...rest] = value as unknown[];
    if (typeof tag !== "string" || rest.length > CONTENT_LIMITS.nodes) return undefined;
    const [first] = rest;
    const hasProps = isRecord(first);
    return {
      tag,
      props: hasProps ? first : {},
      children: (hasProps ? rest.slice(1) : rest).map((child) => expand(child, depth + 1)),
    };
  };
  if (!Array.isArray(input) || input.length > CONTENT_LIMITS.nodes) return undefined;
  return (input as unknown[]).map((node) => expand(node, 0));
}
