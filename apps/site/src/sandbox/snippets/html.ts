import type { Catalogue, CatalogueEntry } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { formatElement } from "./format.ts";
import { htmlAttributeValue, htmlText, jsStringLiteral } from "./escape.ts";
import { writeChildren, type Dialect } from "./markup.ts";
import {
  WRAPPED_TEXT_NOTE,
  detailComment,
  loggedOf,
  snippetModel,
  type Snippet,
  type SnippetProp,
} from "./model.ts";

function writeAttribute(prop: SnippetProp): string {
  return prop.value.kind === "flag"
    ? prop.attribute
    : `${prop.attribute}="${htmlAttributeValue(prop.value.text)}"`;
}

const DIALECT: Dialect = {
  attribute: writeAttribute,
  text: htmlText,
  selfClosing: false,
  blocks: false,
};

/** The element as markup, and a script that listens for its events, for a page with no framework. */
export function htmlSnippet(
  state: SandboxState,
  entry: CatalogueEntry,
  catalogue: Catalogue,
): Snippet {
  const model = snippetModel(state, entry, catalogue);
  const element = formatElement({
    tag: model.tag,
    attributes: model.props.map(writeAttribute),
    children: writeChildren(model.content, DIALECT),
    selfClosing: false,
  });
  const notes = model.wrapsText ? [WRAPPED_TEXT_NOTE] : [];
  if (model.events.length === 0) return { code: element, notes };
  const listeners = model.events.map(
    (event) =>
      `  element.addEventListener(${jsStringLiteral(event.name, '"')}, (event) => {\n` +
      `    console.log(${loggedOf(event)});${detailComment(event)}\n` +
      "  });",
  );
  const script = [
    "<script>",
    `  const element = document.querySelector(${jsStringLiteral(model.tag, '"')});`,
    ...listeners,
    "</script>",
  ].join("\n");
  return { code: `${element}\n\n${script}`, notes };
}
