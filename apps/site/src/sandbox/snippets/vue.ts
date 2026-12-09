import type { Catalogue, CatalogueEntry } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { formatElement } from "./format.ts";
import { hasEdgeOrRepeatedSpace, htmlAttributeValue, htmlText, jsStringLiteral } from "./escape.ts";
import { writeChildren, type Dialect } from "./markup.ts";
import {
  WRAPPED_TEXT_NOTE,
  detailComment,
  handlerSuffix,
  loggedOf,
  snippetModel,
  type Snippet,
  type SnippetProp,
} from "./model.ts";

/** A string a template takes between quotes as it is, once `&` and `"` are entities. */
const PLAIN_ATTRIBUTE = /^[^\p{Cc}\p{Cs}\u2028\u2029]*$/u;
/**
 * Text a template takes as it is, in any position and beside any neighbour: no brace (the
 * delimiters are `{{` and `}}`, with or without space inside, and a brace at the edge of a text
 * makes one with whatever is written next to it), no control, and nothing a compiler would condense.
 */
const PLAIN_TEXT = /^[^{}\p{Cc}\p{Cs}\u2028\u2029]*$/u;
/** Characters of a string inside `{{ }}` that the template could read before the script does. */
const INTERPOLATED = "{}<>&@";

/**
 * A string as the template of Vue reads it: an attribute where it can be, and otherwise a binding
 * of a string literal, inside an attribute whose entities the template reads first.
 */
function writeBoundText(attribute: string, text: string): string {
  return `:${attribute}="${htmlAttributeValue(jsStringLiteral(text, "'"))}"`;
}

/**
 * The attribute's name (`full-width`), as an attribute for text and as a binding for a number or a
 * flag. A binding sets a property where the element has one of that name, and the attribute where
 * it does not, which the kebab-case name never is: it works before the element is defined too.
 */
function writeProp(prop: SnippetProp): string {
  switch (prop.value.kind) {
    case "flag":
      return `:${prop.attribute}="true"`;
    case "number":
      return `:${prop.attribute}="${prop.value.text}"`;
    case "text":
      return PLAIN_ATTRIBUTE.test(prop.value.text)
        ? `${prop.attribute}="${htmlAttributeValue(prop.value.text)}"`
        : writeBoundText(prop.attribute, prop.value.text);
  }
}

/** Text a template takes as it is, or an interpolation of a string where it would not read it so. */
function writeText(text: string): string {
  return PLAIN_TEXT.test(text) && !hasEdgeOrRepeatedSpace(text)
    ? htmlText(text)
    : `{{ ${jsStringLiteral(text, "'", INTERPOLATED)} }}`;
}

const DIALECT: Dialect = { attribute: writeProp, text: writeText, selfClosing: true, blocks: true };

const VUE_NOTES = [
  'Tell the compiler the tags are custom elements, or Vue looks for components of that name: in the compiler options, set isCustomElement to (tag) => tag.startsWith("idg-").',
  "A binding sets a property where the element has one of that name and an attribute otherwise: the kebab-case names here are attributes, which the element reads, and work before it is defined.",
];
const VUE_EVENT_NOTE =
  "With isCustomElement set, Vue keeps the case of a custom element's event name, so @idgChange listens for idgChange. If your Vue version does not, add the listener with a ref and addEventListener.";

/** The element as a Vue template, with a handler for each event. */
export function vueSnippet(
  state: SandboxState,
  entry: CatalogueEntry,
  catalogue: Catalogue,
): Snippet {
  const model = snippetModel(state, entry, catalogue);
  const wrapped = model.wrapsText ? [WRAPPED_TEXT_NOTE] : [];
  const handlers = model.events.map((event) => ({
    event,
    name: `on${handlerSuffix(event.name)}`,
  }));
  const element = formatElement(
    {
      tag: model.tag,
      attributes: [
        ...model.props.map(writeProp),
        ...handlers.map(({ event, name }) => `@${event.name}="${name}"`),
      ],
      children: writeChildren(model.content, DIALECT),
      selfClosing: true,
    },
    1,
  );
  const template = `<template>\n${element}\n</template>`;
  if (handlers.length === 0) return { code: template, notes: [...VUE_NOTES, ...wrapped] };
  const functions = handlers.map(
    ({ event, name }) =>
      `function ${name}(event) {\n  console.log(${loggedOf(event)});${detailComment(event)}\n}`,
  );
  const script = ["<script setup>", functions.join("\n\n"), "</script>"].join("\n");
  return { code: `${script}\n\n${template}`, notes: [...VUE_NOTES, VUE_EVENT_NOTE, ...wrapped] };
}
