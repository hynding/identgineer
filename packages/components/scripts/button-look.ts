import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { collapseCssWhitespace } from "./css-whitespace.ts";

/**
 * idg-button's look for a native `<button>` or `<a>` in the light DOM, for a page that draws many
 * buttons and would rather not hydrate a component for each. It is made from the very rules the
 * component's shadow root is styled with, so the two cannot drift apart: the host's rules and the
 * inner control's go to the one element, `.idg-button-look`, and each size and variant becomes a
 * class of its own (`.idg-button-look-sm`, `.idg-button-look-ghost`), one class each as in the
 * source, so the order of the rules decides between them as it does there. What needs the
 * component's own markup, properties or script is left out: the busy spinner and the control's
 * position, which only makes it the spinner's containing block, the shortcut hint, the full width,
 * the switch to a new variant without a transition and the hiding of a server-drawn button whose
 * label is not parsed yet. A selector it does not know stops the build, so a new rule is given an
 * equivalent or left out on purpose. A page may keep only the sizes and variants it draws.
 */
export const BUTTON_LOOK_SOURCES = [
  new URL("../src/styles/control.css", import.meta.url),
  new URL("../src/components/button/button.css", import.meta.url),
] as const;

export interface LookSource {
  readonly file: string;
  readonly css: string;
}

const LOOK = "idg-button-look";
const HEADER =
  "/* idg-button's look for a native <button> or <a> in the light DOM, made from the rules of its\n" +
  "   shadow root by the components package's scripts/button-look.ts. Do not edit. */\n";
/** What only the component's markup, properties or script give a meaning to. */
const LEFT_OUT =
  /:host\(\[full-width\]\)|:host\(\[s-id\]|\.spinner(?![\w-])|\.shortcut(?![\w-])|\.restyled(?![\w-])/;
/**
 * What a rule of the control alone declares that only the component's markup needs: its position,
 * which makes it the containing block of the busy spinner, which the look leaves out, and would make
 * a native element a positioned box painted above content it overlaps.
 */
const CONTROL_ONLY = { selector: ".control", property: /^position$/ } as const;
/** Groups whose rules are kept, each mapped: these names whole, not the start of a longer one. */
const GROUPS = /^@(supports|container|media)(?![\w-])/;
/**
 * At-rules left out whole: keyframes, which only the spinner's animation names. Any other at-rule
 * (`@layer`, `@scope`, `@starting-style`, `@import`…) stops the build, so a new one is given a
 * meaning here or left out on purpose rather than passed through or dropped unseen.
 */
const LEFT_OUT_AT_RULES = /^@keyframes(?![\w-])/;

interface Selector {
  readonly text: string;
  readonly line: number;
}

interface StyleRule {
  readonly kind: "rule";
  readonly selectors: readonly Selector[];
  readonly body: string;
}

interface Group {
  readonly kind: "group";
  readonly prelude: string;
  readonly rules: readonly Node[];
}

type Node = StyleRule | Group | { readonly kind: "left-out" };

/** A stylesheet without its comments, and the line of the source each of its characters is on. */
interface Stripped {
  readonly text: string;
  readonly lines: readonly number[];
}

/**
 * The text with what is inside parentheses, brackets and quoted strings made `_`, and each escaped
 * character with its backslash, each character kept in its place, so a selector's own commas and
 * whitespace, and a block's own semicolons and colons, can be told from its arguments' and from
 * escaped ones.
 */
function topLevel(text: string): string {
  let out = "";
  let depth = 0;
  let quote = "";
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    if (char === "\\") {
      out += "_".repeat(text.slice(index, index + 2).length);
      index++;
    } else if (quote !== "") {
      if (char === quote) quote = "";
      out += "_";
    } else if (char === '"' || char === "'") {
      quote = char;
      out += "_";
    } else {
      if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
      out += depth > 0 ? "_" : char;
      if (char === "(" || char === "[") depth++;
    }
  }
  return out;
}

/** The selectors of a list, split only at its own commas, each with the line it starts on. */
function selectorList(sheet: Stripped, start: number, end: number): Selector[] {
  const prelude = sheet.text.slice(start, end);
  const commas = [...topLevel(prelude).matchAll(/,/g)].map((comma) => comma.index);
  return [0, ...commas.map((comma) => comma + 1)].map((from, at) => {
    const raw = prelude.slice(from, commas[at] ?? prelude.length);
    const leading = raw.length - raw.trimStart().length;
    return { text: raw.trim(), line: sheet.lines[start + from + leading] ?? 0 };
  });
}

/**
 * The rules of a stylesheet without its comments, until the end or the brace that closes a group.
 */
function parse(sheet: Stripped, file: string, group?: number): { nodes: Node[]; end: number } {
  const css = sheet.text;
  const nodes: Node[] = [];
  let index = group === undefined ? 0 : group + 1;
  for (;;) {
    while (index < css.length && /\s/.test(css.charAt(index))) index++;
    if (index >= css.length) {
      if (group === undefined) return { nodes, end: index };
      throw new Error(`${file}:${String(sheet.lines[group])}: a block that is never closed`);
    }
    if (css.charAt(index) === "}") {
      if (group !== undefined) return { nodes, end: index + 1 };
      throw new Error(`${file}:${String(sheet.lines[index])}: a closing brace with no block open`);
    }
    const open = css.indexOf("{", index);
    if (open === -1) {
      throw new Error(`${file}:${String(sheet.lines[index])}: a rule without a block`);
    }
    const prelude = css.slice(index, open).trim();
    if (GROUPS.test(prelude)) {
      const inner = parse(sheet, file, open);
      nodes.push({ kind: "group", prelude, rules: inner.nodes });
      index = inner.end;
    } else if (LEFT_OUT_AT_RULES.test(prelude)) {
      index = matchingBrace(sheet, file, open) + 1;
      nodes.push({ kind: "left-out" });
    } else if (prelude.startsWith("@")) {
      throw new Error(
        `${file}:${String(sheet.lines[index])}: the at-rule "${/^@[\w-]*/.exec(prelude)?.[0] ?? "@"}", which this generator does not read`,
      );
    } else {
      const close = matchingBrace(sheet, file, open);
      const body = css.slice(open + 1, close);
      const nested = body.indexOf("{");
      if (nested !== -1) {
        throw new Error(
          `${file}:${String(sheet.lines[open + 1 + nested])}: a rule nested in "${prelude}", which this generator does not read`,
        );
      }
      checkDeclarations(sheet, file, open + 1, close);
      nodes.push({ kind: "rule", selectors: selectorList(sheet, index, open), body });
      index = close + 1;
    }
  }
}

/** The places of a block's own semicolons, from its start, not those in strings, `url()` or escaped. */
function semicolons(body: string): number[] {
  return [...topLevel(body).matchAll(/;/g)].map((semicolon) => semicolon.index);
}

/** A block's declarations, each as written, split at its own semicolons; see `semicolons`. */
function split(body: string): { readonly from: number; readonly text: string }[] {
  const at = semicolons(body);
  return [0, ...at.map((semicolon) => semicolon + 1)].map((from, index) => ({
    from,
    text: body.slice(from, at[index] ?? body.length),
  }));
}

/** Stops the build at a declaration with no colon of its own, naming the file and its line. */
function checkDeclarations(sheet: Stripped, file: string, start: number, end: number): void {
  for (const { from, text } of split(sheet.text.slice(start, end))) {
    if (text.trim() !== "" && !topLevel(text).includes(":")) {
      const leading = text.length - text.trimStart().length;
      throw new Error(
        `${file}:${String(sheet.lines[start + from + leading])}: the declaration "${text.trim()}", which has no colon`,
      );
    }
  }
}

function matchingBrace(sheet: Stripped, file: string, open: number): number {
  let depth = 0;
  for (let index = open; index < sheet.text.length; index++) {
    if (sheet.text.charAt(index) === "{") depth++;
    if (sheet.text.charAt(index) === "}" && --depth === 0) return index;
  }
  throw new Error(`${file}:${String(sheet.lines[open])}: a block that is never closed`);
}

/** Which sizes and variants a page keeps, each of all of them where not given. */
export interface LookChoice {
  readonly sizes?: readonly string[];
  readonly variants?: readonly string[];
}

const CHOICE = /\.(size|variant)-([\w-]+)/g;

/** Whether a selector names a size or a variant the choice leaves out. */
function chosen(selector: string, choice: LookChoice): boolean {
  return [...selector.matchAll(CHOICE)].every(([, kind, name = ""]) => {
    const kept = kind === "size" ? choice.sizes : choice.variants;
    return kept === undefined || kept.includes(name);
  });
}

/** `.idg-button-look`, alone or with a size, a variant or the label, at the head of a selector. */
const FROM_LOOK = new RegExp(`^\\.${LOOK}(?:-[\\w-]+)?(?![\\w-])`);

/** The light-DOM selector of a shadow root's, or undefined for one left out. */
function lightSelector(selector: Selector, file: string, choice: LookChoice): string | undefined {
  const where = `${file}:${String(selector.line)}`;
  const { text } = selector;
  if (LEFT_OUT.test(text)) return undefined;
  if ([...topLevel(text).matchAll(CHOICE)].length !== [...text.matchAll(CHOICE)].length) {
    throw new Error(
      `${where}: a size or variant inside parentheses in "${text}", which a choice of sizes and variants could not keep or leave out`,
    );
  }
  if (!chosen(text, choice)) return undefined;
  const mapped = (text === "*" ? `.${LOOK}` : text)
    .replace(/:host\(\[hidden\]\)/g, `.${LOOK}[hidden]`)
    .replace(/:host(?![\w(-])/g, `.${LOOK}`)
    .replace(/\.control(?![\w-])/g, `.${LOOK}`)
    .replace(/\.(?:size|variant)-([\w-]+)/g, `.${LOOK}-$1`)
    .replace(/\.label(?![\w-])/g, `.${LOOK}-label`);
  const foreignClass = /\.([\w-]+)/.exec(mapped.replace(new RegExp(`\\.${LOOK}[\\w-]*`, "g"), ""));
  if (mapped.includes(":host") || foreignClass !== null || /\s/.test(topLevel(mapped))) {
    throw new Error(`${where}: no light-DOM equivalent for the selector "${text}"`);
  }
  if (!FROM_LOOK.test(mapped)) {
    throw new Error(
      `${where}: the selector "${text}" does not start from .${LOOK}, so its rule would reach beyond the look`,
    );
  }
  return mapped;
}

/**
 * A text's whitespace outside quoted strings made one space a run, but at its end, where it is
 * dropped; a string's is kept as it is.
 */
function collapsedWhitespace(text: string): string {
  let out = "";
  let quote = "";
  let space = false;
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    if (quote === "" && /\s/.test(char)) {
      space = true;
      continue;
    }
    if (space) out += " ";
    space = false;
    if (char === "\\") {
      out += text.slice(index, index + 2);
      index++;
      continue;
    }
    if (quote === "" && (char === '"' || char === "'")) quote = char;
    else if (char === quote) quote = "";
    out += char;
  }
  return out;
}

/**
 * A block's declarations on one line, each `name:value`, split at their own semicolons, not those
 * in a string or a `url()`, with whitespace outside strings made one space and then taken out
 * where the build takes it out of the component's stylesheets, so that each value is the one the
 * component's shadow root has (a script reading a custom property sees it as written).
 */
function declarations(body: string, leftOut?: RegExp): string {
  return split(body)
    .map(({ text }) => collapseCssWhitespace(collapsedWhitespace(text)).trim())
    .filter((declaration) => declaration !== "")
    .map((declaration) => {
      const colon = topLevel(declaration).indexOf(":");
      return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()] as const;
    })
    .filter(([property]) => leftOut?.test(property) !== true)
    .map(([property, value]) => `${property}:${value}`)
    .join(";");
}

function serialised(nodes: readonly Node[], file: string, choice: LookChoice): string[] {
  return nodes.flatMap((node): string[] => {
    if (node.kind === "left-out") return [];
    if (node.kind === "group") {
      const inner = serialised(node.rules, file, choice);
      return inner.length === 0 ? [] : [`${node.prelude}{${inner.join("")}}`];
    }
    const selectors = node.selectors.flatMap((selector) => {
      const light = lightSelector(selector, file, choice);
      return light === undefined ? [] : [light];
    });
    const controlOnly = node.selectors.every(({ text }) => text === CONTROL_ONLY.selector);
    const body = declarations(node.body, controlOnly ? CONTROL_ONLY.property : undefined);
    return selectors.length === 0 || body === "" ? [] : [`${selectors.join(",")}{${body}}`];
  });
}

/** The sizes and the variants the rules name, each kind in the order first named. */
function namedChoices(
  nodes: readonly Node[],
  named = { size: new Set<string>(), variant: new Set<string>() },
) {
  for (const node of nodes) {
    if (node.kind === "group") namedChoices(node.rules, named);
    if (node.kind !== "rule") continue;
    for (const selector of node.selectors) {
      for (const [, kind, name = ""] of selector.text.matchAll(CHOICE)) {
        named[kind === "size" ? "size" : "variant"].add(name);
      }
    }
  }
  return named;
}

/**
 * Refuses a choice that names a size or a variant the stylesheets have not, such as a misspelt one.
 */
function checkChoice(nodes: readonly Node[], choice: LookChoice): void {
  const named = namedChoices(nodes);
  for (const [kind, kept] of [
    ["size", choice.sizes],
    ["variant", choice.variants],
  ] as const) {
    const unknown = (kept ?? []).filter((name) => !named[kind].has(name));
    if (unknown.length > 0) {
      throw new Error(
        `no ${kind} ${unknown.map((name) => `"${name}"`).join(", ")} in idg-button's stylesheets, which have ${[...named[kind]].join(", ")}`,
      );
    }
  }
}

const NEWLINE = /[\n\r\f]/;
/** CSS's whitespace, which JavaScript's `\s` is wider than: a no-break space is a name's character. */
const WHITESPACE = /[ \t\n\r\f]/;
/** What separates tokens of itself: whitespace, a block's braces and punctuation, a comment. */
const SEPARATOR = /^$|[ \t\n\r\f{}();,:/]/;

/**
 * Whether text on both sides of a comment would run together once it is taken out: an escaped
 * character before it is one of a name's, whatever it is.
 */
function joins(before: string, escaped: boolean, after: string): boolean {
  return (escaped || !SEPARATOR.test(before)) && !SEPARATOR.test(after);
}

/**
 * Where an escape that starts at a place ends: after its character, or after up to six hex digits
 * and the one whitespace that may close them, which is the escape's and separates nothing.
 */
function escapeEnd(css: string, index: number): number {
  let end = index + 1;
  while (end < index + 7 && /[0-9a-f]/i.test(css.charAt(end))) end++;
  if (end === index + 1) return index + 2;
  if (css.startsWith("\r\n", end)) return end + 2;
  return WHITESPACE.test(css.charAt(end)) ? end + 1 : end;
}

/** Whether a name before a comment would become a function's once the comment is taken out. */
function makesFunction(before: string, escaped: boolean, after: string): boolean {
  return after === "(" && (escaped || !SEPARATOR.test(before));
}

/** Whether an unquoted `url(` opens at a place: not the end of a longer name, nor `url("…")`. */
function unquotedUrl(css: string, index: number): boolean {
  if (css.slice(index, index + 4).toLowerCase() !== "url(" || /[\w-]/.test(css.charAt(index - 1))) {
    return false;
  }
  let at = index + 4;
  while (WHITESPACE.test(css.charAt(at))) at++;
  return !/^["')]?$/.test(css.charAt(at));
}

/**
 * A stylesheet without its comments, by one pass over it: each comment runs from its opening to the
 * first closing after it, and a quoted string, where an opening is text, is kept whole, as is an
 * escaped character. A comment or a string that is never closed stops the build, with the file and
 * the line it opens on, and so do seven things the generator does not read as CSS would: a string
 * with a raw line break in it, which CSS ends at the break; a brace in a string, or an escaped one,
 * which the blocks are not looked for around; a comment between two characters of a value or a
 * selector, which CSS reads as two tokens and taking it out would join into one (`0/**\/4px`, an
 * escaped separator before it included, which is a character of a name, and the whitespace that
 * ends a hex escape, which is the escape's); a comment between a name and a parenthesis, which
 * taking it out would make a function's (`calc/**\/(`); a comment between a slash
 * and a star, which taking it out would make an opening; and an unquoted `url(`, in which an
 * opening is text.
 */
function stripped(css: string, file: string): Stripped {
  let text = "";
  /** The last character kept, which a comment taken out must not join to the next. */
  let last = "";
  /** Whether that character was escaped. */
  let escaped = false;
  const lines: number[] = [];
  let line = 1;
  let index = 0;
  /** Keeps the text up to a place, the last character of it escaped or not. */
  const keep = (end: number, escapedLast = false): void => {
    escaped = escapedLast;
    for (; index < end && index < css.length; index++) {
      last = css.charAt(index);
      text += last;
      lines.push(line);
      if (css.charAt(index) === "\n") line++;
    }
  };
  const located = (problem: string): Error => new Error(`${file}:${String(line)}: ${problem}`);
  while (index < css.length) {
    const char = css.charAt(index);
    if (char === "\\") {
      if (/[{}]/.test(css.charAt(index + 1))) {
        throw located("an escaped brace, which this generator does not read");
      }
      keep(escapeEnd(css, index), true);
    } else if (char === '"' || char === "'") {
      let end = index + 1;
      for (;;) {
        if (end >= css.length) throw located("a string that is never closed");
        const inside = css.charAt(end);
        if (NEWLINE.test(inside)) throw located("a string with a line break in it");
        if (inside === "{" || inside === "}") {
          throw located("a brace inside a string, which this generator does not read");
        }
        if (inside === char) break;
        end += inside === "\\" ? 2 : 1;
      }
      keep(end + 1);
    } else if (char === "/" && css.charAt(index + 1) === "*") {
      const close = css.indexOf("*/", index + 2);
      if (close === -1) throw located("a comment that is never closed");
      const after = css.charAt(close + 2);
      if (joins(last, escaped, after)) {
        throw located("a comment between two tokens, which taking it out would join");
      }
      if (makesFunction(last, escaped, after)) {
        throw located(
          "a comment between a name and a parenthesis, which taking it out would make a function",
        );
      }
      if (last === "/" && after === "*") {
        throw located(
          "a comment between a slash and a star, which taking it out would open a comment",
        );
      }
      for (; index < close + 2; index++) if (css.charAt(index) === "\n") line++;
    } else if (unquotedUrl(css, index)) {
      throw located("an unquoted url(), which is to be quoted");
    } else {
      keep(index + 1);
    }
  }
  return { text, lines };
}

/** A stylesheet without its comments; see `stripped`. */
export function withoutComments(css: string, file: string): string {
  return stripped(css, file).text;
}

/**
 * The look's stylesheet, one rule a line, from the component's stylesheets in the order its shadow
 * root has them, with every size and variant or only those chosen.
 */
export function buttonLook(sources: readonly LookSource[], choice: LookChoice = {}): string {
  const sheets = sources.map(({ file, css }) => ({
    file,
    nodes: parse(stripped(css, file), file).nodes,
  }));
  checkChoice(
    sheets.flatMap((sheet) => sheet.nodes),
    choice,
  );
  const rules = sheets.flatMap(({ file, nodes }) => serialised(nodes, file, choice));
  return `${HEADER}${rules.join("\n")}\n`;
}

/** The look made from the component's own stylesheets, as they are on disk. */
export function buttonLookOfComponent(choice: LookChoice = {}): string {
  return buttonLook(
    BUTTON_LOOK_SOURCES.map((source) => ({
      file: source.pathname.split("/").at(-1) ?? "",
      css: readFileSync(source, "utf8"),
    })),
    choice,
  );
}

/** Writes the look, every size and variant, beside the package's build and into its test pages. */
function main(): void {
  const css = buttonLookOfComponent();
  for (const folder of ["../dist/", "../www/"]) {
    const target = new URL(folder, import.meta.url);
    mkdirSync(target, { recursive: true });
    writeFileSync(new URL("button-look.css", target), css);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
