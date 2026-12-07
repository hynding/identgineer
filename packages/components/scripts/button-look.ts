import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * idg-button's look for a native `<button>` or `<a>` in the light DOM, for a page that draws many
 * buttons and would rather not hydrate a component for each. It is made from the very rules the
 * component's shadow root is styled with, so the two cannot drift apart: the host's rules and the
 * inner control's go to the one element, `.idg-button-look`, and each size and variant becomes a
 * class of its own (`.idg-button-look-sm`, `.idg-button-look-ghost`), one class each as in the
 * source, so the order of the rules decides between them as it does there. What needs the
 * component's own markup or properties is left out: the busy spinner, the shortcut hint and the full
 * width. A selector it does not know stops the build, so a new rule is given an equivalent or left
 * out on purpose. A page may keep only the sizes and variants it draws.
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
/** What only the component's markup or properties give a meaning to. */
const LEFT_OUT = /:host\(\[full-width\]\)|\.spinner(?![\w-])|\.shortcut(?![\w-])/;
/** Groups whose rules are kept, each mapped; any other at-rule (keyframes) is left out. */
const GROUPS = /^@(supports|container|media)\b/;

interface StyleRule {
  readonly kind: "rule";
  readonly selectors: readonly string[];
  readonly body: string;
}

interface Group {
  readonly kind: "group";
  readonly prelude: string;
  readonly rules: readonly Node[];
}

type Node = StyleRule | Group | { readonly kind: "left-out" };

/** The rules of a stylesheet without its comments, until the end or the brace that closes a group. */
function parse(css: string, start = 0): { nodes: Node[]; end: number } {
  const nodes: Node[] = [];
  let index = start;
  for (;;) {
    while (index < css.length && /\s/.test(css.charAt(index))) index++;
    if (index >= css.length || css.charAt(index) === "}") return { nodes, end: index + 1 };
    const open = css.indexOf("{", index);
    if (open === -1) throw new Error(`a rule without a block at "${css.slice(index, index + 40)}"`);
    const prelude = css.slice(index, open).trim();
    if (GROUPS.test(prelude)) {
      const inner = parse(css, open + 1);
      nodes.push({ kind: "group", prelude, rules: inner.nodes });
      index = inner.end;
    } else if (prelude.startsWith("@")) {
      index = matchingBrace(css, open) + 1;
      nodes.push({ kind: "left-out" });
    } else {
      const close = matchingBrace(css, open);
      nodes.push({
        kind: "rule",
        selectors: prelude.split(",").map((selector) => selector.trim()),
        body: css.slice(open + 1, close),
      });
      index = close + 1;
    }
  }
}

function matchingBrace(css: string, open: number): number {
  let depth = 0;
  for (let index = open; index < css.length; index++) {
    if (css.charAt(index) === "{") depth++;
    if (css.charAt(index) === "}" && --depth === 0) return index;
  }
  throw new Error(`an unclosed block at "${css.slice(open, open + 40)}"`);
}

/** Which sizes and variants a page keeps, each of all of them where not given. */
export interface LookChoice {
  readonly sizes?: readonly string[];
  readonly variants?: readonly string[];
}

/** Whether a selector names a size or a variant the choice leaves out. */
function chosen(selector: string, choice: LookChoice): boolean {
  return [...selector.matchAll(/\.(size|variant)-([\w-]+)/g)].every(([, kind, name = ""]) => {
    const kept = kind === "size" ? choice.sizes : choice.variants;
    return kept === undefined || kept.includes(name);
  });
}

/** The light-DOM selector of a shadow root's, or undefined for one left out. */
function lightSelector(selector: string, file: string, choice: LookChoice): string | undefined {
  if (LEFT_OUT.test(selector) || !chosen(selector, choice)) return undefined;
  const mapped = (selector === "*" ? `.${LOOK}` : selector)
    .replace(/:host\(\[hidden\]\)/g, `.${LOOK}[hidden]`)
    .replace(/:host(?![\w(-])/g, `.${LOOK}`)
    .replace(/\.control(?![\w-])/g, `.${LOOK}`)
    .replace(/\.(?:size|variant)-([\w-]+)/g, `.${LOOK}-$1`)
    .replace(/\.label(?![\w-])/g, `.${LOOK}-label`);
  const foreignClass = /\.([\w-]+)/.exec(mapped.replace(new RegExp(`\\.${LOOK}[\\w-]*`, "g"), ""));
  if (mapped.includes(":host") || foreignClass !== null || /\s/.test(mapped)) {
    throw new Error(`${file}: no light-DOM equivalent for the selector "${selector}"`);
  }
  return mapped;
}

/** A block's declarations on one line, each `name:value`, whitespace in a value made one space. */
function declarations(body: string): string {
  return body
    .split(";")
    .map((declaration) => declaration.replace(/\s+/g, " ").trim())
    .filter((declaration) => declaration !== "")
    .map((declaration) => {
      const colon = declaration.indexOf(":");
      return `${declaration.slice(0, colon).trim()}:${declaration.slice(colon + 1).trim()}`;
    })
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
    return selectors.length === 0 ? [] : [`${selectors.join(",")}{${declarations(node.body)}}`];
  });
}

/** The line of a stylesheet a place in it is on, from 1, for an error that says where. */
function lineAt(css: string, index: number): number {
  let line = 1;
  for (let at = css.indexOf("\n"); at !== -1 && at < index; at = css.indexOf("\n", at + 1)) line++;
  return line;
}

/**
 * A stylesheet without its comments, by one pass over it: each comment runs from its opening to the
 * first closing after it, and a quoted string, where an opening is text, is kept whole. A comment or
 * a string that is never closed stops the build, with the file and the line it opens on.
 */
export function withoutComments(css: string, file: string): string {
  let kept = "";
  let index = 0;
  while (index < css.length) {
    const char = css.charAt(index);
    if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < css.length && css.charAt(end) !== char) end += css.charAt(end) === "\\" ? 2 : 1;
      if (end >= css.length) {
        throw new Error(`${file}:${String(lineAt(css, index))}: a string that is never closed`);
      }
      kept += css.slice(index, end + 1);
      index = end + 1;
    } else if (char === "/" && css.charAt(index + 1) === "*") {
      const close = css.indexOf("*/", index + 2);
      if (close === -1) {
        throw new Error(`${file}:${String(lineAt(css, index))}: a comment that is never closed`);
      }
      index = close + 2;
    } else {
      kept += char;
      index++;
    }
  }
  return kept;
}

/**
 * The look's stylesheet, one rule a line, from the component's stylesheets in the order its shadow
 * root has them, with every size and variant or only those chosen.
 */
export function buttonLook(sources: readonly LookSource[], choice: LookChoice = {}): string {
  const rules = sources.flatMap(({ file, css }) =>
    serialised(parse(withoutComments(css, file)).nodes, file, choice),
  );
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
