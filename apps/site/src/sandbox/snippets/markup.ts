import { htmlAttributeValue } from "./escape.ts";
import { formatElement, indented } from "./format.ts";
import type { SnippetElement, SnippetNode, SnippetProp } from "./model.ts";

/**
 * What differs between the frameworks in writing the tree of an element's content: how an attribute
 * and a text are written, how an element with nothing in it is closed, and whether elements alone
 * may stand one to a line (all but HTML, whose parser would keep the whitespace between them as
 * text; JSX, Vue and Angular drop whitespace that has a line break between elements).
 */
export interface Dialect {
  readonly attribute: (prop: SnippetProp) => string;
  readonly text: (text: string) => string;
  /** An element with nothing in it is written `<tag />`, not `<tag></tag>`. */
  readonly selfClosing: boolean;
  readonly blocks: boolean;
}

function writeElement(node: SnippetElement, dialect: Dialect): string {
  const slot = node.slot === undefined ? [] : [`slot="${htmlAttributeValue(node.slot)}"`];
  // A void element has no closing tag, and a closing `</br>` is read as another `<br>`.
  if (node.tag === "br") return `${["<br", ...slot].join(" ")}${dialect.selfClosing ? " />" : ">"}`;
  return formatElement({
    tag: node.tag,
    attributes: [...slot, ...node.props.map(dialect.attribute)],
    children: writeChildren(node.children, dialect),
    selfClosing: dialect.selfClosing,
  });
}

/**
 * The nodes as an element's children: inline where any is text, which a template reads exactly as
 * written, and a block of elements, one to a line, where all are elements and the framework allows.
 */
export function writeChildren(nodes: readonly SnippetNode[], dialect: Dialect): string {
  const written = nodes.map((node) =>
    node.kind === "text" ? dialect.text(node.text) : writeElement(node, dialect),
  );
  const elementsAlone = nodes.length > 0 && nodes.every((node) => node.kind === "element");
  if (!dialect.blocks || !elementsAlone) return written.join("");
  return `\n${indented(written.join("\n"), 1)}\n`;
}
