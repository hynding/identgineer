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
 * out on purpose.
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
  "   shadow root (scripts/button-look.ts) when the package is built. Do not edit. */\n";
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

/** The light-DOM selector of a shadow root's, or undefined for one left out. */
function lightSelector(selector: string, file: string): string | undefined {
  if (LEFT_OUT.test(selector)) return undefined;
  const mapped = (selector === "*" ? `.${LOOK}` : selector)
    .replace(/:host\(\[hidden\]\)/g, `.${LOOK}[hidden]`)
    .replace(/:host(?![\w(-])/g, `.${LOOK}`)
    .replace(/\.control(?![\w-])/g, `.${LOOK}`)
    .replace(/\.(?:size|variant)-([\w-]+)/g, `.${LOOK}-$1`)
    .replace(/\.label(?![\w-])/g, `.${LOOK}-label`);
  const foreignClass = /\.([\w-]+)/g.exec(mapped.replace(new RegExp(`\\.${LOOK}[\\w-]*`, "g"), ""));
  if (mapped.includes(":host") || foreignClass !== null || /\s/.test(mapped)) {
    throw new Error(`${file}: no light-DOM equivalent for the selector "${selector}"`);
  }
  return mapped;
}

/** A block's declarations at an indent, their own relative indents kept and blank lines dropped. */
function indented(body: string, indent: string): string {
  const lines = body.split("\n").filter((line) => line.trim() !== "");
  const least = Math.min(...lines.map((line) => /^ */.exec(line)?.[0].length ?? 0));
  return lines.map((line) => `${indent}${line.slice(least).trimEnd()}\n`).join("");
}

function serialised(nodes: readonly Node[], file: string, indent: string): string[] {
  return nodes.flatMap((node): string[] => {
    if (node.kind === "left-out") return [];
    if (node.kind === "group") {
      const inner = serialised(node.rules, file, `${indent}  `);
      return inner.length === 0
        ? []
        : [`${indent}${node.prelude} {\n${inner.join("\n")}${indent}}\n`];
    }
    const selectors = node.selectors.map((selector) => lightSelector(selector, file));
    if (selectors.every((selector) => selector === undefined)) return [];
    if (selectors.includes(undefined)) {
      throw new Error(`${file}: "${node.selectors.join(", ")}" mixes kept and left-out selectors`);
    }
    const head = selectors.map((selector) => `${indent}${String(selector)}`).join(",\n");
    return [`${head} {\n${indented(node.body, `${indent}  `)}${indent}}\n`];
  });
}

/** The look's stylesheet, from the component's stylesheets in the order its shadow root has them. */
export function buttonLook(sources: readonly LookSource[]): string {
  const sections = sources.map(({ file, css }) => {
    const rules = serialised(parse(css.replace(/\/\*[\s\S]*?\*\//g, "")).nodes, file, "");
    return [`/* ${file} */\n`, ...rules].join("\n");
  });
  return `${HEADER}\n${sections.join("\n")}`;
}

/** Writes the look beside the package's build and into its test pages' folder. */
function main(): void {
  const css = buttonLook(
    BUTTON_LOOK_SOURCES.map((source) => ({
      file: source.pathname.split("/").at(-1) ?? "",
      css: readFileSync(source, "utf8"),
    })),
  );
  for (const folder of ["../dist/", "../www/"]) {
    const target = new URL(folder, import.meta.url);
    mkdirSync(target, { recursive: true });
    writeFileSync(new URL("button-look.css", target), css);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
