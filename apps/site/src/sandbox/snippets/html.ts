import type { CatalogueEntry } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { formatElement } from "./format.ts";
import { htmlAttributeValue, htmlText, jsStringLiteral } from "./escape.ts";
import {
  detailComment,
  loggedOf,
  snippetModel,
  type SlotNode,
  type Snippet,
  type SnippetProp,
} from "./model.ts";

function writeAttribute(prop: SnippetProp): string {
  return prop.value.kind === "flag"
    ? prop.attribute
    : `${prop.attribute}="${htmlAttributeValue(prop.value.text)}"`;
}

/** The one place that says what HTML writes for a node of the default slot. */
function writeSlot(node: SlotNode): string {
  return htmlText(node.text);
}

/** The element as markup, and a script that listens for its events, for a page with no framework. */
export function htmlSnippet(state: SandboxState, entry: CatalogueEntry): Snippet {
  const model = snippetModel(state, entry);
  const element = formatElement({
    tag: model.tag,
    attributes: model.props.map(writeAttribute),
    children: model.slot.map(writeSlot).join(""),
    selfClosing: false,
  });
  if (model.events.length === 0) return { code: element, notes: [] };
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
  return { code: `${element}\n\n${script}`, notes: [] };
}
