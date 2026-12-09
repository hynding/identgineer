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
  type SnippetNode,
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

// What HTML cannot carry: a page reads a NUL as nothing or as U+FFFD, so the element would hold
// something other than what is set. (A lone surrogate cannot be set: the sandbox refuses it in
// every text.) The snippets of the frameworks write a NUL as an escape of a string.
const NUL = "\0";
const UNCARRIED_NOTE =
  "HTML cannot carry a NUL: a page reads it as nothing or as U+FFFD, so the element here would not hold what is set. The React, Vue and Angular snippets write it as an escape.";

function holdsUncarried(model: ReturnType<typeof snippetModel>): boolean {
  const inNodes = (nodes: readonly SnippetNode[]): boolean =>
    nodes.some((node) =>
      node.kind === "text"
        ? node.text.includes(NUL)
        : inProps(node.props) || inNodes(node.children),
    );
  const inProps = (props: readonly SnippetProp[]): boolean =>
    props.some((prop) => prop.value.kind !== "flag" && prop.value.text.includes(NUL));
  return inProps(model.props) || inNodes(model.content);
}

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
  const notes = [
    ...(model.wrapsText ? [WRAPPED_TEXT_NOTE] : []),
    ...(holdsUncarried(model) ? [UNCARRIED_NOTE] : []),
  ];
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
