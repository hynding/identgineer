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

// What HTML cannot carry: a page reads a NUL as nothing or as U+FFFD and a lone surrogate, which is
// not text at all, as U+FFFD, so the element would hold something other than what is set. The
// snippets of the frameworks write both as escapes of a string.
const UNCARRIED = /\0|\p{Surrogate}/u;
const UNCARRIED_NOTE =
  "HTML cannot carry a NUL or a lone surrogate: a page reads each as nothing or as U+FFFD, so the element here would not hold what is set. The React, Vue and Angular snippets write them as escapes.";

function holdsUncarried(model: ReturnType<typeof snippetModel>): boolean {
  return (
    model.slot.some((node) => UNCARRIED.test(node.text)) ||
    model.props.some((prop) => prop.value.kind !== "flag" && UNCARRIED.test(prop.value.text))
  );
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
  const notes = holdsUncarried(model) ? [UNCARRIED_NOTE] : [];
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
