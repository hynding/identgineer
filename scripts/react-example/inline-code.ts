import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// happy-dom is a dependency of other workspace packages, not of the root, so it is found from one of them
// (the tarball gate does the same). Only what is used here is declared.
interface DomElement {
  readonly localName: string;
  readonly textContent: string | null;
  readonly attributes: ArrayLike<{ name: string; value: string }>;
  hasAttribute(name: string): boolean;
}
interface DomWindow {
  readonly document: {
    write(html: string): void;
    querySelector(selector: string): unknown;
    querySelectorAll(selector: string): Iterable<DomElement>;
  };
  readonly happyDOM: { close(): Promise<void> };
}
/** The value as a URL parser reads its scheme: without the spaces and control characters before and inside it. */
function withoutSpaces(value: string): string {
  return Array.from(value)
    .filter((character) => character.charCodeAt(0) > 0x20)
    .join("")
    .toLowerCase();
}

const END_MARKER = "end-of-page-marker";
const HAPPY_DOM = createRequire(
  new URL("../../packages/variations/package.json", import.meta.url),
).resolve("happy-dom");

/**
 * What a page holds that a strict policy would refuse, found by parsing it as a browser does (a regular
 * expression cannot read HTML: the case and the spacing of a tag are the parser's to decide). A script
 * must name its file and hold no text; no element has a handler attribute, a `javascript:` URL or an
 * inline style. A comment is not read, as in a browser.
 */
export async function inlineCodeProblems(html: string): Promise<string[]> {
  const { Window } = (await import(pathToFileURL(HAPPY_DOM).href)) as {
    Window: new (options: object) => DomWindow;
  };
  const window = new Window({
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
    },
  });
  try {
    // A parser that meets an element it cannot close reads the rest of the page as its text, and the
    // end of the page then never appears: the marker says whether everything was read.
    window.document.write(`${html}<i id="${END_MARKER}"></i>`);
    const problems: string[] = [];
    if (window.document.querySelector(`#${END_MARKER}`) === null) {
      problems.push("markup that does not close, so that the rest of the page was not read");
    }
    for (const element of window.document.querySelectorAll("*")) {
      const tag = element.localName;
      if (
        tag === "script" &&
        (!element.hasAttribute("src") || (element.textContent ?? "").trim() !== "")
      ) {
        problems.push("an inline script");
      }
      if (tag === "style") problems.push("a style element");
      for (const { name, value } of Array.from(element.attributes)) {
        const lower = name.toLowerCase();
        if (lower.startsWith("on")) problems.push(`the handler attribute ${lower} on <${tag}>`);
        if (lower === "style") problems.push(`a style attribute on <${tag}>`);
        if (withoutSpaces(value).startsWith("javascript:")) {
          problems.push(`a javascript: URL in ${lower} on <${tag}>`);
        }
      }
    }
    return problems;
  } finally {
    await window.happyDOM.close();
  }
}
