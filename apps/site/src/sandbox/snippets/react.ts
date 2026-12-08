import type { CatalogueEntry } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { formatElement } from "./format.ts";
import { isPlainJsxString, isPlainJsxText, jsStringLiteral } from "./escape.ts";
import {
  detailComment,
  handlerSuffix,
  loggedOf,
  snippetModel,
  type SlotNode,
  type Snippet,
  type SnippetProp,
} from "./model.ts";

/**
 * The attribute's own name (`full-width`), not the property's: every React version sets it, as an
 * attribute, and the element reads its attributes, where React 18's custom elements take nothing
 * else.
 */
function writeProp(prop: SnippetProp): string {
  switch (prop.value.kind) {
    case "flag":
      return prop.attribute;
    case "number":
      return `${prop.attribute}={${prop.value.text}}`;
    case "text":
      return isPlainJsxString(prop.value.text)
        ? `${prop.attribute}="${prop.value.text}"`
        : `${prop.attribute}={${jsStringLiteral(prop.value.text, '"')}}`;
  }
}

/** The one place that says what JSX writes for a node of the default slot. */
function writeSlot(node: SlotNode): string {
  return isPlainJsxText(node.text) ? node.text : `{${jsStringLiteral(node.text, '"')}}`;
}

const REACT_NOTES = [
  "React 19 sets a prop as a property where the element has one of that name and as an attribute otherwise; React 18 and earlier set attributes only. Attribute names such as full-width work in both.",
  "React 19 listens for a custom element's event through the prop `on` plus its name (onidgChange). React 18 and earlier do not: add the listener with a ref and addEventListener.",
];

/** The element as JSX, with a handler for each event, in the form React 19 reads. */
export function reactSnippet(state: SandboxState, entry: CatalogueEntry): Snippet {
  const model = snippetModel(state, entry);
  const handlers = model.events.map((event) => ({
    event,
    name: `handle${handlerSuffix(event.name)}`,
  }));
  const attributes = [
    ...model.props.map(writeProp),
    ...handlers.map(({ event, name }) => `on${event.name}={${name}}`),
  ];
  const parts = {
    tag: model.tag,
    attributes,
    children: model.slot.map(writeSlot).join(""),
    selfClosing: true,
  };
  if (handlers.length === 0) return { code: formatElement(parts), notes: [REACT_NOTES[0] ?? ""] };
  const stubs = handlers.map(
    ({ event, name }) =>
      `  const ${name} = (event) => {\n` +
      `    console.log(${loggedOf(event)});${detailComment(event)}\n` +
      "  };",
  );
  const code = [
    "function Example() {",
    stubs.join("\n\n"),
    "",
    "  return (",
    formatElement(parts, 2),
    "  );",
    "}",
  ].join("\n");
  return { code, notes: REACT_NOTES };
}
