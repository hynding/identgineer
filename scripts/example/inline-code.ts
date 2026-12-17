import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// happy-dom is a dependency of other workspace packages, not of the root, so it is found from one of them
// (the tarball gate does the same). Only what is used here is declared.
interface DomElement {
  readonly localName: string;
  readonly textContent: string | null;
  readonly attributes: ArrayLike<{ name: string; value: string }>;
  /** The inert document fragment of a `<template>`: its elements are not in the document's own list. */
  readonly content?: { querySelectorAll(selector: string): Iterable<DomElement> };
  readonly childElementCount: number;
  hasAttribute(name: string): boolean;
}
interface DomWindow {
  readonly document: {
    write(html: string): void;
    querySelector(selector: string): DomElement | null;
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

// Attributes that load or navigate to what their value names (`ping`, a list, is read in elementProblems).
const URL_ATTRIBUTES = [
  "href",
  "src",
  "action",
  "formaction",
  "xlink:href",
  "poster",
  "manifest",
  "background",
];
// Attributes that hold a list of candidates, each a URL and a descriptor.
const SRCSET_ATTRIBUTES = ["srcset", "imagesrcset"];
// What an SVG animation may change into: a URL, when the attribute it animates is one.
const ANIMATION_VALUES = ["to", "from", "by", "values"];

// Elements whose content a browser reads as text, up to their end tag or the end of the page. The
// parser used here reads elements inside them where a browser has text: one left open takes in the
// rest of the page, and its markup is never run. `<noscript>` is not among them: markup inside a
// closed one is what a browser without scripting shows, and its rules are checked. A browser with
// scripting reads it as text, though, so one that never closes is refused (see endOfPageRead).
const TEXT_ONLY = ["textarea", "title", "xmp", "iframe", "noembed", "noframes", "plaintext"];

const isSpace = (character: string | undefined) =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\r" ||
  character === "\f";

/** The URL of each candidate of a `srcset`, read as the HTML standard reads it: a comma inside a URL stays in it. */
export function srcsetUrls(value: string): string[] {
  const urls: string[] = [];
  let position = 0;
  while (position < value.length) {
    while (position < value.length && (isSpace(value[position]) || value[position] === ",")) {
      position += 1;
    }
    if (position >= value.length) break;
    const start = position;
    while (position < value.length && !isSpace(value[position])) position += 1;
    let url = value.slice(start, position);
    if (url.endsWith(",")) {
      while (url.endsWith(",")) url = url.slice(0, -1);
    } else {
      // The descriptors run to the next comma outside parentheses.
      let depth = 0;
      while (position < value.length && !(value[position] === "," && depth === 0)) {
        if (value[position] === "(") depth += 1;
        if (value[position] === ")" && depth > 0) depth -= 1;
        position += 1;
      }
    }
    if (url !== "") urls.push(url);
  }
  return urls;
}

/** The URL a `<meta http-equiv="refresh">` goes to, if it goes anywhere: `5;url=/next` is `/next`, `5` is nothing. */
export function refreshTarget(content: string): string | undefined {
  let position = 0;
  // A browser skips the whitespace before the time, and follows the URL after it.
  while (position < content.length && isSpace(content[position])) position += 1;
  while (position < content.length && "0123456789.".includes(content[position] ?? "")) {
    position += 1;
  }
  while (
    position < content.length &&
    (isSpace(content[position]) || ";,".includes(content[position] ?? ""))
  ) {
    position += 1;
  }
  let target = content.slice(position).trim();
  if (target.slice(0, 3).toLowerCase() === "url") {
    const afterName = target.slice(3).trimStart();
    if (afterName.startsWith("=")) target = afterName.slice(1).trim();
  }
  const quote = target[0];
  if (quote === "'" || quote === '"') {
    const end = target.indexOf(quote, 1);
    target = end === -1 ? target.slice(1) : target.slice(1, end);
  }
  return target === "" ? undefined : target;
}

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

/** Why a URL that sits in the value of another attribute (a candidate, a target) is not allowed. */
function urlProblem(tag: string, value: string, base: string): string | undefined {
  return attributeProblem(tag, "href", value, base);
}

type Attributes = readonly { readonly name: string; readonly value: string }[];

function attributeValue(attributes: Attributes, wanted: string): string | undefined {
  return attributes.find(({ name }) => name.toLowerCase() === wanted)?.value;
}

/** The rules that read more than one attribute of an element, or a list inside one. */
function elementProblems(tag: string, attributes: Attributes, base: string): string[] {
  const problems: string[] = [];
  for (const { name, value } of attributes) {
    if (!SRCSET_ATTRIBUTES.includes(name.toLowerCase())) continue;
    for (const url of srcsetUrls(value)) {
      const problem = urlProblem(tag, url, base);
      if (problem !== undefined) problems.push(`${name.toLowerCase()} candidate: ${problem}`);
    }
  }
  // `ping` is a list of URLs, separated by ASCII whitespace.
  const ping = attributeValue(attributes, "ping");
  for (const url of ping === undefined ? [] : ping.split(/[ \t\n\r\f]+/).filter(Boolean)) {
    const problem = urlProblem(tag, url, base);
    if (problem !== undefined) problems.push(`a ping URL: ${problem}`);
  }
  if (tag === "meta" && attributeValue(attributes, "http-equiv")?.toLowerCase() === "refresh") {
    const target = refreshTarget(attributeValue(attributes, "content") ?? "");
    const problem = target === undefined ? undefined : urlProblem(tag, target, base);
    if (problem !== undefined) problems.push(`a refresh: ${problem}`);
  }
  const animated = attributeValue(attributes, "attributename")?.toLowerCase();
  if ((tag === "animate" || tag === "set") && animated !== undefined) {
    if (URL_ATTRIBUTES.includes(animated)) {
      for (const { name, value } of attributes) {
        if (!ANIMATION_VALUES.includes(name.toLowerCase())) continue;
        for (const candidate of value.split(";")) {
          const problem = urlProblem(tag, candidate.trim(), base);
          if (problem !== undefined)
            problems.push(`${name.toLowerCase()} of an animation of ${animated}: ${problem}`);
        }
      }
    }
  }
  return problems;
}

/** The elements, and those inside each `<template>` (however deep): they are inert, and a script could clone them in. */
function withTemplateContents(elements: readonly DomElement[]): DomElement[] {
  return elements.flatMap((element) => [
    element,
    ...(element.localName === "template" && element.content !== undefined
      ? withTemplateContents([...element.content.querySelectorAll("*")])
      : []),
  ]);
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
    problems.push(...elementProblems(tag, attributes, base));
  }
  return problems;
}
const HAPPY_DOM = createRequire(
  new URL("../../packages/variations/package.json", import.meta.url),
).resolve("happy-dom");

type HappyWindow = new (options: object) => DomWindow;
const WINDOW_SETTINGS = {
  settings: {
    disableJavaScriptEvaluation: true,
    disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true,
  },
};

/**
 * Whether the end of the page is reached when `<noscript>` is read as a browser with scripting reads it,
 * as text up to its end tag. happy-dom reads it as markup, and ends it at `</body>`, so it is read again
 * with the parser's own table saying otherwise for that one parse: the parse is synchronous, and the table
 * is put back before anything else can run.
 */
async function endOfPageRead(html: string, marker: string, Window: HappyWindow): Promise<boolean> {
  const { default: elementConfig } = (await import(
    pathToFileURL(join(dirname(HAPPY_DOM), "config", "HTMLElementConfig.js")).href
  )) as { default: Record<string, { contentModel: string }> };
  const noscript = elementConfig["noscript"];
  if (noscript === undefined) throw new Error("happy-dom no longer describes <noscript>");
  const window = new Window(WINDOW_SETTINGS);
  const asMarkup = noscript.contentModel;
  try {
    noscript.contentModel = "rawText";
    window.document.write(`${html}<i id="${marker}"></i>`);
  } finally {
    noscript.contentModel = asMarkup;
  }
  try {
    return window.document.querySelector(`#${marker}`) !== null;
  } finally {
    await window.happyDOM.close();
  }
}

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
  const { Window } = (await import(pathToFileURL(HAPPY_DOM).href)) as { Window: HappyWindow };
  const window = new Window(WINDOW_SETTINGS);
  try {
    // A parser that meets an element it cannot close reads the rest of the page as its text, and the
    // end of the page then never appears: the marker says whether everything was read.
    // The marker's id is made for each call, so that a page cannot hold one that stands in for it.
    const marker = `end-of-page-${randomUUID()}`;
    window.document.write(`${html}<i id="${marker}"></i>`);
    const problems: string[] = [];
    if (
      window.document.querySelector(`#${marker}`) === null ||
      !(await endOfPageRead(html, marker, Window))
    ) {
      problems.push("markup that does not close, so that the rest of the page was not read");
    }
    const elements = withTemplateContents([...window.document.querySelectorAll("*")]);
    for (const element of elements) {
      if (TEXT_ONLY.includes(element.localName) && element.childElementCount > 0) {
        problems.push(
          `markup inside a <${element.localName}>, which a browser reads as text: one that does not close takes in the rest of the page`,
        );
      }
    }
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
