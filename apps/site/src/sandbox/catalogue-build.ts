import { wrapParts } from "../content/long-names.ts";
import type {
  ComponentExample,
  ExampleElement,
  ExampleNode,
} from "../examples/component-example.ts";
import { COMPONENT_EXAMPLES } from "../examples/component-examples.ts";
import { clipAtWord } from "../reference/clip.ts";
import type {
  ComponentDoc,
  PropertyDoc,
  SlotDoc,
  TypeMemberDoc,
} from "../reference/component-docs.ts";
import { groupComponents, type Bundle } from "../reference/component-groups.ts";
import { firstSentence } from "../reference/component-pages.ts";
import {
  SAMPLE_PICTURES,
  fitsControl,
  isPropName,
  isSettableAttribute,
  type Catalogue,
  type CatalogueEntry,
  type CatalogueSlot,
  type Control,
  type ControlledProp,
  type PropValue,
  type UncontrolledProp,
  type UrlKind,
} from "./catalogue.ts";
import { SLOT_EDITORS, type SlotEditors } from "./slot-editors.ts";
import {
  ELEMENTS,
  SLOT_CONTENT,
  TEXT,
  checkSlots,
  propsOfElement,
  type SlotContent,
  type SlotNode,
} from "./slot-content.ts";

type Examples = Readonly<Record<string, ComponentExample>>;

/**
 * A summary with a zero-width space where a long name in it may wrap (`wrapParts`), so a package's
 * name breaks between its parts on a phone. It is written here, at build time, so the sandbox's
 * pages take no script for it, and a zero-width space is not read aloud.
 */
function wrappable(text: string): string {
  return wrapParts(text).join("\u200B");
}

/** A description beside a control: the first sentence of the property's own, cut at a word. */
const DESCRIPTION_LIMIT = 160;
/** A type named in a reason, cut at a word: some are whole object literals. */
const TYPE_LIMIT = 120;

/** The member is the literal type of a string written as a type, as Stencil lists the empty one. */
function quotedLiteral(type: string): string | undefined {
  const match = /^"(.*)"$|^'(.*)'$/.exec(type);
  return match === null ? undefined : (match[1] ?? match[2]);
}

/** A member of a type, read as a literal value, a primitive, or neither. */
type Member =
  | { readonly kind: "literal"; readonly value: string | number }
  | { readonly kind: "primitive"; readonly type: "string" | "number" | "boolean" | "empty" }
  | { readonly kind: "other"; readonly type: string };

function memberOf({ type, value }: TypeMemberDoc): Member {
  if (value !== undefined && type === "string") return { kind: "literal", value };
  if (value !== undefined && type === "number" && Number.isFinite(Number(value))) {
    return { kind: "literal", value: Number(value) };
  }
  const quoted = quotedLiteral(type);
  if (quoted !== undefined) return { kind: "literal", value: quoted };
  if (type === "string" || type === "number" || type === "boolean") {
    return { kind: "primitive", type };
  }
  if (type === "undefined" || type === "null") return { kind: "primitive", type: "empty" };
  return { kind: "other", type };
}

/** A default as the file writes it (`"md"`, `false`, `3`), read as a value; none for `undefined`. */
function defaultOf(text: string | undefined): PropValue | undefined {
  if (text === undefined) return undefined;
  if (text === "true" || text === "false") return text === "true";
  const quoted = quotedLiteral(text);
  if (quoted !== undefined) return quoted;
  const number = Number(text);
  return text.trim() !== "" && Number.isFinite(number) ? number : undefined;
}

/** Whether a property's value is a link, as its name says (`href`, `hrefTemplate`, `url`). */
function urlOf(name: string): { readonly url?: UrlKind } {
  return /^(?:href|url)(?:[A-Z]|$)|(?:Href|Url)(?:[A-Z]|$)/.test(name) ? { url: "link" } : {};
}

/** Whether a property is a picture the element loads, as its name says (`src`, `avatarSrc`). */
function isPicture(name: string): boolean {
  return /^src(?:[A-Z]|$)|Src(?:[A-Z]|$)/.test(name);
}

/** The control a property's type allows, or why there is none. */
function controlOf(prop: PropertyDoc): Control | string {
  const members = (prop.values ?? []).map(memberOf);
  const other = members.find((member) => member.kind === "other");
  if (members.length === 0 || other !== undefined) {
    const { head } = clipAtWord(prop.type || "not documented", TYPE_LIMIT);
    return `A page sets it from a script: its type, ${head}, is not text, a number, on or off, or a choice.`;
  }
  const primitives = new Set(
    members.flatMap((member) => (member.kind === "primitive" ? [member.type] : [])),
  );
  const literals = members.flatMap((member) => (member.kind === "literal" ? [member.value] : []));
  const optional = primitives.has("empty");
  primitives.delete("empty");
  const fallback = defaultOf(prop.default);
  const control: Control | undefined =
    primitives.size === 0 && literals.length > 0
      ? { kind: "choice", options: literals, optional: optional || fallback === undefined }
      : primitives.size === 1 && literals.length === 0 && primitives.has("boolean")
        ? { kind: "boolean" }
        : primitives.size === 1 && primitives.has("string") && isPicture(prop.name)
          ? { kind: "choice", options: [...SAMPLE_PICTURES], optional: true, pictures: true }
          : primitives.size === 1 && primitives.has("string")
            ? { kind: "text", ...urlOf(prop.name) }
            : primitives.size === 1 && literals.length === 0 && primitives.has("number")
              ? { kind: "number" }
              : undefined;
  if (control === undefined) {
    const { head } = clipAtWord(prop.type, TYPE_LIMIT);
    return `Its type, ${head}, mixes kinds of value that no one control sets.`;
  }
  // A boolean's default is either value; its control, as yet with no default, would not take false.
  const fits =
    control.kind === "boolean" ? typeof fallback === "boolean" : fitsControl(control, fallback);
  return fallback !== undefined && fits ? ({ ...control, default: fallback } as Control) : control;
}

function descriptionOf({ description }: PropertyDoc | SlotDoc): string {
  const end = description.search(/[.!?](?:\s|$)/);
  const sentence = end < 0 ? description : description.slice(0, end + 1);
  return clipAtWord(sentence.replaceAll("`", ""), DESCRIPTION_LIMIT).head;
}

// An identity element draws its owner's picture only once its client has signed someone in, and a
// client is a script's object the frame never makes: a control there would change nothing drawn.
const SIGNED_IN_PICTURE =
  "The element draws it only for someone its client has signed in, and the sandbox gives it no client.";

/** Each property with its control, or with the reason it has none. */
function propsOf(doc: ComponentDoc): {
  readonly props: ControlledProp[];
  readonly uncontrolled: UncontrolledProp[];
} {
  const props: ControlledProp[] = [];
  const uncontrolled: UncontrolledProp[] = [];
  const takesClient = doc.properties.some((prop) => prop.name === "client");
  for (const prop of doc.properties) {
    if (!isPropName(prop.name)) {
      uncontrolled.push({ name: prop.name, reason: "Its name is not one the sandbox sets." });
      continue;
    }
    if (takesClient && isPicture(prop.name)) {
      uncontrolled.push({ name: prop.name, reason: SIGNED_IN_PICTURE });
      continue;
    }
    const control = controlOf(prop);
    const { attribute } = prop;
    if (typeof control === "string") {
      uncontrolled.push({ name: prop.name, reason: control });
    } else if (attribute === undefined || !isSettableAttribute(attribute)) {
      uncontrolled.push({
        name: prop.name,
        reason: "It has no attribute the sandbox sets: a page sets it from a script.",
      });
    } else {
      props.push({ name: prop.name, attribute, description: descriptionOf(prop), control });
    }
  }
  return { props, uncontrolled };
}

/** An example's attribute as the value its property's control takes, if it takes it. */
function startValue(control: Control, value: string | true): PropValue | undefined {
  const read: unknown =
    value === true
      ? control.kind === "boolean"
        ? true
        : ""
      : control.kind === "number"
        ? Number(value)
        : control.kind === "boolean"
          ? value !== "false"
          : control.kind === "choice" && typeof control.options[0] === "number"
            ? Number(value)
            : value;
  return fitsControl(control, read) ? read : undefined;
}

/** The example's first element, when it is the component itself. */
function exampleElement(tag: string, examples: Examples): ExampleElement | undefined {
  const [first] = examples[tag]?.nodes ?? [];
  return typeof first === "object" && first.tag === tag ? first : undefined;
}

/**
 * What the sandbox starts a component's properties with: the settings of its example on the
 * component's page, when the example's first element is the component itself, so the preview
 * first shows what the reference does. Attributes that are not a property with a control are left
 * out.
 */
function startProps(
  element: ExampleElement | undefined,
  props: readonly ControlledProp[],
): Record<string, PropValue> {
  const values: Record<string, PropValue> = {};
  for (const [attribute, value] of Object.entries(element?.attributes ?? {})) {
    const prop = props.find((candidate) => candidate.attribute === attribute);
    const read = prop === undefined ? undefined : startValue(prop.control, value);
    if (prop !== undefined && read !== undefined) values[prop.name] = read;
  }
  return values;
}

/**
 * An example's nodes as slot content: text where the place takes text, and each element the place
 * takes with its children read the same way and the attributes its component has a control for.
 * Anything else is left out, with what is inside it.
 */
function exampleContent(
  nodes: readonly ExampleNode[],
  takes: readonly string[],
  catalogue: Catalogue,
): SlotNode[] {
  return nodes.flatMap((node): SlotNode[] => {
    if (typeof node === "string") return takes.includes(TEXT) ? [node] : [];
    const children = ELEMENTS[node.tag];
    if (!takes.includes(node.tag) || children === undefined) return [];
    const props = startProps(node, propsOfElement(node.tag, catalogue));
    return [
      { tag: node.tag, props, children: exampleContent(node.children ?? [], children, catalogue) },
    ];
  });
}

/**
 * What the sandbox starts a component's slots with: its example's content, each node in the slot
 * its `slot` attribute names (the default slot without one), where that slot has an editor that
 * takes it. Content the editors do not take is left out, and content past the bounds leaves the
 * slots empty.
 */
function startSlots(
  entry: CatalogueEntry,
  element: ExampleElement | undefined,
  catalogue: Catalogue,
): SlotContent {
  const slots: Record<string, SlotNode[]> = {};
  for (const slot of entry.slots) {
    if (slot.content === undefined) continue;
    const nodes = (element?.children ?? []).filter((child) => {
      const name = typeof child === "string" ? undefined : child.attributes?.slot;
      return (typeof name === "string" ? name : "") === slot.name;
    });
    const content = exampleContent(nodes, SLOT_CONTENT[slot.content], catalogue);
    if (content.length > 0) slots[slot.name] = content;
  }
  return checkSlots(slots, entry, catalogue) ?? {};
}

/** Each slot with the kind of content its editor takes, or the reason it has none. */
function slotsOf(doc: ComponentDoc, editors: SlotEditors): CatalogueSlot[] {
  return doc.slots.map((slot) => {
    const editor = editors[doc.tag]?.[slot.name];
    const description = descriptionOf(slot);
    if (editor === undefined) return { name: slot.name, description };
    return typeof editor === "string"
      ? { name: slot.name, description, content: editor }
      : { name: slot.name, description, reason: editor.reason };
  });
}

function entryOf(
  doc: ComponentDoc,
  group: string,
  examples: Examples,
  editors: SlotEditors,
): CatalogueEntry {
  const { props, uncontrolled } = propsOf(doc);
  return {
    tag: doc.tag,
    summary: wrappable(firstSentence(doc)),
    group,
    props,
    uncontrolled,
    events: doc.events.map((event) => ({ name: event.name, detail: event.detail })),
    defaultSlot: doc.slots.some((slot) => slot.name === ""),
    slots: slotsOf(doc, editors),
    start: { props: startProps(exampleElement(doc.tag, examples), props), slots: {} },
    ...(doc.accessibility === undefined ? {} : { accessibility: doc.accessibility }),
  };
}

/**
 * The catalogue of every documented component, in the groups and order of the components' index:
 * a control for each property whose type is text, a number, on or off, or a choice of literals,
 * with its default from the documentation, and a reason for each other property; its events, an
 * editor or the reason for none for each of its slots (`slot-editors.ts`), and the settings and
 * slot content it starts with. A slot the editors do not name has neither, which the catalogue's
 * test refuses and a page reading the catalogue refuses whole.
 */
export function sandboxCatalogue(
  docs: readonly ComponentDoc[],
  bundles: readonly Bundle[],
  examples: Examples = COMPONENT_EXAMPLES,
  editors: SlotEditors = SLOT_EDITORS,
): Catalogue {
  const entries = groupComponents(docs, bundles).flatMap((group) =>
    group.components.map((doc) => entryOf(doc, group.title, examples, editors)),
  );
  // A slot's start may hold other components, checked by their own entries.
  const catalogue = { components: entries };
  return {
    components: entries.map((entry) => ({
      ...entry,
      start: {
        props: entry.start.props,
        slots: startSlots(entry, exampleElement(entry.tag, examples), catalogue),
      },
    })),
  };
}

/**
 * The catalogue the preview frame is given: what it checks a message against and draws by (each
 * component's tag, properties, attributes, controls, events and default slot), without the text
 * only the page shows, so the frame's page stays small.
 */
export function frameCatalogue(catalogue: Catalogue): Catalogue {
  return {
    components: catalogue.components.map((entry) => ({
      tag: entry.tag,
      events: entry.events,
      defaultSlot: entry.defaultSlot,
      summary: "",
      group: "",
      props: entry.props.map((prop) => ({ ...prop, description: "" })),
      uncontrolled: [],
      slots: entry.slots.map((slot) =>
        slot.content === undefined
          ? { name: slot.name, description: "", reason: "" }
          : { name: slot.name, description: "", content: slot.content },
      ),
      start: { props: {}, slots: {} },
    })),
  };
}
