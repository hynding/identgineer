// The guide file is built as a small tree and written by one serialiser, which escapes every text
// and attribute value by one function for its context. Nothing is written by joining strings of
// markup: an element can only be one of the tags listed here, with only the attributes listed for
// it, so the file can hold no script, link, frame, form, handler or style attribute, whatever the
// text in it says.

/** The elements a guide file may contain. */
export const GUIDE_TAGS = [
  "html",
  "head",
  "meta",
  "title",
  "style",
  "body",
  "header",
  "main",
  "section",
  "h1",
  "h2",
  "h3",
  "p",
  "ul",
  "li",
  "div",
  "span",
  "code",
  "figure",
  "figcaption",
  "table",
  "caption",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "img",
] as const;

export type GuideTag = (typeof GUIDE_TAGS)[number];

const VOID_TAGS: ReadonlySet<GuideTag> = new Set(["meta", "img"]);
const BODY_ATTRIBUTES = [
  "class",
  "id",
  "data-theme",
  "data-scheme",
  "aria-hidden",
  "aria-labelledby",
] as const;

/** The attributes each element may carry; an image's are written by `logoImg` alone. */
export const GUIDE_ATTRIBUTES: Readonly<Record<GuideTag, readonly string[]>> = {
  html: ["lang", "dir"],
  head: [],
  meta: ["charset", "name", "content", "http-equiv"],
  title: [],
  style: [],
  body: ["class"],
  header: BODY_ATTRIBUTES,
  main: BODY_ATTRIBUTES,
  section: BODY_ATTRIBUTES,
  h1: BODY_ATTRIBUTES,
  h2: BODY_ATTRIBUTES,
  h3: BODY_ATTRIBUTES,
  p: BODY_ATTRIBUTES,
  ul: BODY_ATTRIBUTES,
  li: BODY_ATTRIBUTES,
  div: BODY_ATTRIBUTES,
  span: BODY_ATTRIBUTES,
  code: [...BODY_ATTRIBUTES, "dir"],
  figure: BODY_ATTRIBUTES,
  figcaption: BODY_ATTRIBUTES,
  table: BODY_ATTRIBUTES,
  caption: BODY_ATTRIBUTES,
  thead: BODY_ATTRIBUTES,
  tbody: BODY_ATTRIBUTES,
  tr: BODY_ATTRIBUTES,
  th: [...BODY_ATTRIBUTES, "scope", "colspan"],
  td: [...BODY_ATTRIBUTES, "colspan"],
  img: [],
};

export interface HtmlText {
  readonly kind: "text";
  readonly value: string;
}

export interface HtmlStyleSheet {
  readonly kind: "stylesheet";
  readonly css: string;
}

export interface HtmlImage {
  readonly kind: "image";
  readonly url: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  readonly className: string;
}

export interface HtmlElement {
  readonly kind: "element";
  readonly tag: GuideTag;
  readonly attributes: readonly (readonly [string, string])[];
  readonly children: readonly HtmlNode[];
}

export type HtmlNode = HtmlText | HtmlStyleSheet | HtmlImage | HtmlElement;

/**
 * Whether HTML's parser reports a code point as an error in its input: a control other than ASCII
 * white space (C0 and C1, and delete), a noncharacter, or a surrogate.
 */
function isInputError(code: number): boolean {
  return (
    (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0c && code !== 0x0d) ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0xfdd0 && code <= 0xfdef) ||
    (code & 0xfffe) === 0xfffe ||
    (code >= 0xd800 && code <= 0xdfff)
  );
}

/**
 * A value escaped for where it is written: text between tags (including a title's), or an attribute
 * value in double quotes. `&`, `<` and `>` are written as references in both, and `"` and `'` in
 * an attribute too, every occurrence of each. The rest is made text an HTML parser reads without
 * an error, so the file conforms whatever words it is given: a carriage return, alone or before a
 * line feed, becomes one line feed (as a parser would read it); every other control but tab and
 * line feed, every noncharacter and a lone surrogate become U+FFFD. Everything else is written as
 * itself.
 */
export function escapeHtml(value: string, context: "text" | "attribute"): string {
  let output = "";
  let afterReturn = false;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const wasAfterReturn = afterReturn;
    afterReturn = character === "\r";
    if (character === "&") output += "&amp;";
    else if (character === "<") output += "&lt;";
    else if (character === ">") output += "&gt;";
    else if (character === '"' && context === "attribute") output += "&quot;";
    else if (character === "'" && context === "attribute") output += "&#39;";
    else if (character === "\r") output += "\n";
    else if (character === "\n") output += wasAfterReturn ? "" : "\n";
    else if (code === 0x0c || isInputError(code)) output += "\uFFFD";
    else output += character;
  }
  return output;
}

function isGuideTag(tag: string): tag is GuideTag {
  return (GUIDE_TAGS as readonly string[]).includes(tag);
}

/** One element, refused unless its tag, its attributes and the kind of its children are allowed. */
export function element(
  tag: GuideTag,
  attributes: readonly (readonly [string, string])[],
  ...children: readonly HtmlNode[]
): HtmlElement {
  if (!isGuideTag(tag) || tag === "img") {
    throw new Error(`a guide file may not hold a ${JSON.stringify(tag)} element built this way`);
  }
  for (const [name] of attributes) {
    if (!GUIDE_ATTRIBUTES[tag].includes(name)) {
      throw new Error(`a ${tag} element of a guide file may not carry ${JSON.stringify(name)}`);
    }
  }
  if (VOID_TAGS.has(tag) && children.length > 0) {
    throw new Error(`a ${tag} element has no children`);
  }
  for (const child of children) {
    if ((child.kind === "stylesheet") !== (tag === "style")) {
      throw new Error("a stylesheet is written into a style element, and nothing else is");
    }
  }
  return { kind: "element", tag, attributes, children };
}

export function text(value: string): HtmlText {
  return { kind: "text", value };
}

/**
 * The text of a style element, refused if it holds a `<`: CSS has no use for one, and without it the
 * text cannot end its element or open a comment.
 */
export function styleSheet(css: string): HtmlStyleSheet {
  if (css.includes("<")) {
    throw new Error("a stylesheet may not hold a '<', which could end its style element");
  }
  return { kind: "stylesheet", css };
}

// The address `logoImage` gives a sanitised logo: its data, percent-encoded, after a fixed prefix.
const LOGO_URL = /^data:image\/svg\+xml;charset=utf-8,[A-Za-z0-9\-._~/:=,%]*$/;

/**
 * An image of a logo: `url` must be the data address `logoImage` gave a sanitised logo, which
 * holds nothing but its percent-encoded SVG; anything else is refused. The image runs nothing and
 * loads nothing, as an SVG drawn through `<img>` cannot.
 */
export function logoImg(
  image: { readonly url: string; readonly width: number; readonly height: number },
  alt: string,
  className: string,
): HtmlImage {
  if (!LOGO_URL.test(image.url)) {
    throw new Error("a guide file draws an image only from a sanitised logo's data address");
  }
  for (const size of [image.width, image.height]) {
    if (!Number.isFinite(size) || size <= 0) {
      throw new Error("an image's size is a positive finite number of pixels");
    }
  }
  return {
    kind: "image",
    url: image.url,
    alt,
    width: Math.max(1, Math.round(image.width)),
    height: Math.max(1, Math.round(image.height)),
    className,
  };
}

function attributeText(attributes: readonly (readonly [string, string])[]): string {
  return attributes.map(([name, value]) => ` ${name}="${escapeHtml(value, "attribute")}"`).join("");
}

function isBlock(node: HtmlElement): boolean {
  return (
    node.children.length > 0 &&
    node.children.every((child) => child.kind === "element" || child.kind === "image")
  );
}

function write(node: HtmlNode, indent: string): string {
  switch (node.kind) {
    case "text":
      return escapeHtml(node.value, "text");
    case "stylesheet":
      return node.css;
    case "image":
      return `<img${attributeText([
        ["src", node.url],
        ["alt", node.alt],
        ["width", String(node.width)],
        ["height", String(node.height)],
        ["class", node.className],
      ])}>`;
    case "element": {
      const open = `<${node.tag}${attributeText(node.attributes)}>`;
      if (VOID_TAGS.has(node.tag)) return open;
      const close = `</${node.tag}>`;
      if (!isBlock(node)) {
        return `${open}${node.children.map((child) => write(child, indent)).join("")}${close}`;
      }
      const inner = `${indent}  `;
      const lines = node.children.map((child) => `${inner}${write(child, inner)}`);
      return [open, ...lines, `${indent}${close}`].join("\n");
    }
  }
}

/** The whole file: the doctype, the tree with block elements one to a line, and a final newline. */
export function serialiseDocument(root: HtmlElement): string {
  return `<!doctype html>\n${write(root, "")}\n`;
}
