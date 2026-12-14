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
/** What a document holds that the rules read: its scripts, and every element's attributes. A browser reports the same. */
export interface DocumentSnapshot {
  readonly scripts: readonly { readonly hasSrc: boolean; readonly text: string }[];
  readonly elements: readonly {
    readonly tag: string;
    readonly attributes: readonly { readonly name: string; readonly value: string }[];
  }[];
}

// Attributes that load or navigate to what their value names.
const URL_ATTRIBUTES = ["href", "src", "action", "formaction", "xlink:href", "poster"];

/**
 * Why an attribute is not allowed, if it is not. A value that names a URL must resolve, against the
 * page, to the page's own origin over http or https (a relative value and a fragment do): that is
 * an allowlist, so `javascript:`, `data:`, `vbscript:`, `blob:` and every scheme not thought of are
 * refused alike. A handler, `style` and `srcdoc` are refused whatever they hold.
 */
export function attributeProblem(
  tag: string,
  attribute: string,
  value: string,
  base: string,
): string | undefined {
  const name = attribute.toLowerCase();
  if (name.startsWith("on")) return `the handler attribute ${name} on <${tag}>`;
  if (name === "style") return `a style attribute on <${tag}>`;
  if (name === "srcdoc") return `a srcdoc attribute on <${tag}>`;
  if (!URL_ATTRIBUTES.includes(name) && !(name === "data" && tag === "object")) return undefined;
  try {
    const resolved = new URL(value, base);
    const own = resolved.origin === new URL(base).origin;
    if (own && (resolved.protocol === "http:" || resolved.protocol === "https:")) return undefined;
  } catch {
    // A value that is not a URL is no more allowed than one of another origin.
  }
  return `${name} on <${tag}> holds ${JSON.stringify(value)}, which is not a URL of the page's own origin`;
}

/** The rules applied to a document, however it was read. */
export function snapshotProblems(snapshot: DocumentSnapshot, base: string): string[] {
  const problems: string[] = [];
  for (const script of snapshot.scripts) {
    if (!script.hasSrc || script.text.trim() !== "") problems.push("an inline script");
  }
  for (const { tag, attributes } of snapshot.elements) {
    if (tag === "style") problems.push("a style element");
    for (const { name, value } of attributes) {
      const problem = attributeProblem(tag, name, value, base);
      if (problem !== undefined) problems.push(problem);
    }
  }
  return problems;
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
export async function inlineCodeProblems(
  html: string,
  base = "https://page.test/",
): Promise<string[]> {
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
    const elements = [...window.document.querySelectorAll("*")];
    return [
      ...problems,
      ...snapshotProblems(
        {
          scripts: elements
            .filter((element) => element.localName === "script")
            .map((element) => ({
              hasSrc: element.hasAttribute("src"),
              text: element.textContent ?? "",
            })),
          elements: elements.map((element) => ({
            tag: element.localName,
            attributes: Array.from(element.attributes),
          })),
        },
        base,
      ),
    ];
  } finally {
    await window.happyDOM.close();
  }
}
