import { wrapParts } from "../content/long-names.ts";
import type { ComponentExample, ExampleElement } from "../examples/component-example.ts";
import { COMPONENT_EXAMPLES } from "../examples/component-examples.ts";
import { clipAtWord } from "../reference/clip.ts";
import type { ComponentDoc, PropertyDoc, TypeMemberDoc } from "../reference/component-docs.ts";
import { groupComponents, type Bundle } from "../reference/component-groups.ts";
import { firstSentence } from "../reference/component-pages.ts";
import {
  SAMPLE_PICTURES,
  SANDBOX_LIMITS,
  fitsControl,
  isPropName,
  isSettableAttribute,
  type Catalogue,
  type CatalogueEntry,
  type Control,
  type ControlledProp,
  type PropValue,
  type StartState,
  type UncontrolledProp,
  type UrlKind,
} from "./catalogue.ts";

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
  return fallback !== undefined && fitsControl(control, fallback)
    ? ({ ...control, default: fallback } as Control)
    : control;
}

function descriptionOf(prop: PropertyDoc): string {
  const end = prop.description.search(/[.!?](?:\s|$)/);
  const sentence = end < 0 ? prop.description : prop.description.slice(0, end + 1);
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

/**
 * What the sandbox starts a component with: the settings of its example on the component's page,
 * when the example's first element is the component itself, so the preview first shows what the
 * reference does. Attributes that are not a property with a control, and text inside other
 * elements, are left out.
 */
function startOf(
  doc: ComponentDoc,
  props: readonly ControlledProp[],
  examples: Examples,
): StartState {
  const [first] = examples[doc.tag]?.nodes ?? [];
  const element: ExampleElement | undefined =
    typeof first === "object" && first.tag === doc.tag ? first : undefined;
  const values: Record<string, PropValue> = {};
  for (const [attribute, value] of Object.entries(element?.attributes ?? {})) {
    const prop = props.find((candidate) => candidate.attribute === attribute);
    const read = prop === undefined ? undefined : startValue(prop.control, value);
    if (prop !== undefined && read !== undefined) values[prop.name] = read;
  }
  const hasDefaultSlot = doc.slots.some((slot) => slot.name === "");
  const text = (element?.children ?? [])
    .filter((child): child is string => typeof child === "string")
    .join(" ")
    .trim();
  return { props: values, slot: hasDefaultSlot ? text.slice(0, SANDBOX_LIMITS.slot) : "" };
}

function entryOf(doc: ComponentDoc, group: string, examples: Examples): CatalogueEntry {
  const { props, uncontrolled } = propsOf(doc);
  return {
    tag: doc.tag,
    summary: wrappable(firstSentence(doc)),
    group,
    props,
    uncontrolled,
    events: doc.events.map((event) => ({ name: event.name, detail: event.detail })),
    defaultSlot: doc.slots.some((slot) => slot.name === ""),
    namedSlots: doc.slots.flatMap((slot) => (slot.name === "" ? [] : [slot.name])),
    start: startOf(doc, props, examples),
    ...(doc.accessibility === undefined ? {} : { accessibility: doc.accessibility }),
  };
}

/**
 * The catalogue of every documented component, in the groups and order of the components' index:
 * a control for each property whose type is text, a number, on or off, or a choice of literals,
 * with its default from the documentation, and a reason for each other property; its events, its
 * slots, and the settings it starts with.
 */
export function sandboxCatalogue(
  docs: readonly ComponentDoc[],
  bundles: readonly Bundle[],
  examples: Examples = COMPONENT_EXAMPLES,
): Catalogue {
  return {
    components: groupComponents(docs, bundles).flatMap((group) =>
      group.components.map((doc) => entryOf(doc, group.title, examples)),
    ),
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
      summary: "",
      group: "",
      props: entry.props.map((prop) => ({ ...prop, description: "" })),
      uncontrolled: [],
      events: entry.events,
      defaultSlot: entry.defaultSlot,
      namedSlots: [],
      start: { props: {}, slot: "" },
    })),
  };
}
