import { Window } from "happy-dom";

/** Where a script stands: the head, the body, or a declarative shadow root. */
export type ScriptPlace = "head" | "body" | "shadow root";

export interface InlineScript {
  /** Its text, as the parsed page has it. */
  readonly text: string;
  readonly place: ScriptPlace;
  /** The names of its attributes. */
  readonly attributes: readonly string[];
  /**
   * Whether the page's bytes hold its opening tag, the text and `</script>` exactly once, so that the
   * text read is the bytes between the tags as written, which a browser hashes for the policy.
   */
  readonly written: boolean;
}

export interface PageScripts {
  readonly inline: readonly InlineScript[];
  readonly external: readonly { readonly src: string; readonly text: string }[];
  /** Each event handler attribute, as `element[attribute]`. */
  readonly handlers: readonly string[];
}

// No script of a parsed page is run or fetched.
const window = new Window({
  settings: {
    disableJavaScriptEvaluation: true,
    disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true,
  },
});

function occurrences(text: string, part: string): number {
  let count = 0;
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length)) count += 1;
  return count;
}

/**
 * Every element under `root`, with the place each stands, a template's or a shadow root's contents
 * included.
 */
function elementsUnder(root: ParentNode, place: ScriptPlace): [Element, ScriptPlace][] {
  return [...root.children].flatMap((element): [Element, ScriptPlace][] => {
    const here: ScriptPlace =
      place === "shadow root" ? place : element.localName === "body" ? "body" : place;
    const inner: [Element, ScriptPlace][] = [];
    if (element.localName === "template") {
      inner.push(...elementsUnder((element as HTMLTemplateElement).content, "shadow root"));
    }
    if (element.shadowRoot !== null) {
      inner.push(...elementsUnder(element.shadowRoot, "shadow root"));
    }
    return [[element, here], ...inner, ...elementsUnder(element, here)];
  });
}

/** A script's opening tag as the page's own build writes it: each attribute quoted, in order. */
function openingTag(element: Element): string {
  const attributes = [...element.attributes].map(({ name, value }) => ` ${name}="${value}"`);
  return `<script${attributes.join("")}>`;
}

/**
 * The scripts and event handlers of a page, read from the page as an HTML parser builds it, so
 * that no spelling of a tag, and nothing inside a comment, is taken for what it is not.
 */
export function scriptsIn(html: string): PageScripts {
  const document = new window.DOMParser().parseFromString(html, "text/html");
  const elements = elementsUnder(document as unknown as ParentNode, "head");
  const inline: InlineScript[] = [];
  const external: { src: string; text: string }[] = [];
  const handlers: string[] = [];
  for (const [element, place] of elements) {
    const names = [...element.attributes].map(({ name }) => name);
    handlers.push(
      ...names
        .filter((name) => name.startsWith("on"))
        .map((name) => `${element.localName}[${name}]`),
    );
    if (element.localName !== "script") continue;
    const text = element.textContent;
    const src = element.getAttribute("src");
    if (src !== null) {
      external.push({ src, text });
      continue;
    }
    inline.push({
      text,
      place,
      attributes: names,
      written: occurrences(html, `${openingTag(element)}${text}</script>`) === 1,
    });
  }
  return { inline, external, handlers };
}
