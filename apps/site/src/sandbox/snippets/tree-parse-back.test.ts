import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { fitsControl, type CatalogueEntry, type ControlledProp } from "../catalogue.ts";
import { drawPreview } from "../frame-preview.ts";
import {
  CONTENT_LIMITS,
  ELEMENTS,
  SLOT_CONTENT,
  TEXT,
  checkSlots,
  propsOfElement,
  type SlotContent,
  type SlotNode,
} from "../slot-content.ts";
import type { SandboxState } from "../state.ts";
import { ACCORDION, ACCORDION_ITEM } from "../test-catalogue.ts";
import { BUTTON, CARD, CATALOGUE, DIALOG, INPUT } from "./fixtures.ts";
import { SNIPPET_WRITERS } from "./index.ts";
import type { Framework } from "./frameworks.ts";

// What a visitor pastes into an app must make the DOM the sandbox's frame draws for that state. Each
// writer's snippet is read the way its framework reads it, as far as a unit test can do cheaply (a
// parser for HTML; a JSX transform for React; the template's own rules for Vue and Angular: its
// interpolations, bindings and whitespace), and the tree that comes out is compared with the tree
// the frame draws, for states built at random from the catalogue with the hostile text of
// `awkward.test.ts` at every depth. The framework harness, which runs the real ones, is the
// check of these readings.

/** A small seeded generator, so a failure names the iteration that can be run again. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

// Characters that mean something in markup, in quotes, in templates and to a parser's
// normalisation: no control but the tab and the line feed, and no lone surrogate, which no state holds.
const ALPHABET = [
  ..."ab Z09-_.,:;!?/+=*#%()[]|~^".split(""),
  ...["&", "<", ">", '"', "'", "`", "{", "}", "@", "$", "\\", "\n", "\t"],
  ...["\u0085", " ", " ", " ", "﻿", "\u{1F600}", "&amp;", "&#60;", "{{ x }}"],
  ...["  ", " ", "</p>", "<script>", "<!--", "-->", "]]>", "@if (a) {", "}"],
];

function randomText(next: () => number): string {
  const length = Math.floor(next() * 10);
  let text = "";
  for (let index = 0; index < length; index += 1) {
    text += ALPHABET[Math.floor(next() * ALPHABET.length)] ?? "";
  }
  return text;
}

// Texts side by side that split a delimiter of some syntax across their boundary.
const HALVES: readonly (readonly [string, string])[] = [
  ["{", "{ 7 * 7 }}"],
  ["{{", "x}}"],
  ["x{", "  y"],
  ["a{", "{b}"],
  ["{{ x }", "}"],
  ["{", "{x}}"],
  ["@", "if (a) {"],
  ["<", "b>"],
  ["&", "amp;"],
  ["&#", "60;"],
  ["}", "}"],
];

/** A text, now and then as two texts side by side that split a delimiter. */
function maybeAdjacent(node: SlotNode, next: () => number): SlotNode[] {
  if (typeof node !== "string" || next() >= 0.35) return [node];
  return [...(HALVES[Math.floor(next() * HALVES.length)] ?? [node])];
}

function pick<T>(list: readonly T[], next: () => number): T | undefined {
  return list[Math.floor(next() * list.length)];
}

function randomValue(prop: ControlledProp, next: () => number): string | number | boolean {
  switch (prop.control.kind) {
    case "boolean":
      return next() < 0.5;
    case "number":
      return Math.round((next() - 0.5) * 2_000) / 8;
    case "choice":
      return pick(prop.control.options, next) ?? "";
    case "text":
      return randomText(next);
  }
}

function randomProps(tag: string, next: () => number): Record<string, string | number | boolean> {
  const props: Record<string, string | number | boolean> = {};
  for (const prop of propsOfElement(tag, CATALOGUE)) {
    if (next() < 0.5) continue;
    const value = randomValue(prop, next);
    if (fitsControl(prop.control, value)) props[prop.name] = value;
  }
  return props;
}

function randomNode(
  takes: readonly string[],
  depth: number,
  next: () => number,
): SlotNode | undefined {
  const choice = pick(takes, next);
  if (choice === undefined) return undefined;
  if (choice === TEXT) return randomText(next);
  const children = ELEMENTS[choice] ?? [];
  const count = depth + 1 >= CONTENT_LIMITS.depth ? 0 : Math.floor(next() * 3);
  const nodes: SlotNode[] = [];
  for (let index = 0; index < count && children.length > 0; index += 1) {
    const child = randomNode(children, depth + 1, next);
    if (child !== undefined) nodes.push(...maybeAdjacent(child, next));
  }
  return { tag: choice, props: randomProps(choice, next), children: nodes };
}

function randomSlots(entry: CatalogueEntry, next: () => number): SlotContent {
  const slots: Record<string, readonly SlotNode[]> = {};
  for (const slot of entry.slots) {
    if (slot.content === undefined || next() < 0.35) continue;
    const nodes: SlotNode[] = [];
    const count = 1 + Math.floor(next() * 3);
    for (let index = 0; index < count; index += 1) {
      const node = randomNode(SLOT_CONTENT[slot.content], 0, next);
      if (node !== undefined) nodes.push(...maybeAdjacent(node, next));
    }
    if (nodes.length > 0) slots[slot.name] = nodes;
  }
  return slots;
}

function randomState(entry: CatalogueEntry, next: () => number): SandboxState | undefined {
  const props: Record<string, string | number | boolean> = {};
  for (const prop of entry.props) {
    if (next() < 0.5) continue;
    const value = randomValue(prop, next);
    if (fitsControl(prop.control, value)) props[prop.name] = value;
  }
  const slots = checkSlots(randomSlots(entry, next), entry, CATALOGUE);
  return slots === undefined ? undefined : { tag: entry.tag, props, slots };
}

// -- The tree, normalised so what a framework and the frame draw alike compares equal ------------

/** The text an attribute is given for a value, as a snippet's template or the frame writes it. */
function attributeText(value: string | number | boolean): string {
  return value === true ? "" : String(value);
}

/**
 * What an element has for a property of its component: the property the frame sets (a boolean is
 * set as one, true or false), or else the attribute a snippet leaves it, a boolean's as `""` or
 * `"true"` for true and `"false"` for false; and else what the component would have, which is its
 * default, or nothing where it has none. No default is assumed: a boolean with none is unset.
 */
function effective(element: Element, prop: ControlledProp): string | undefined {
  const own = (element as unknown as Record<string, unknown>)[prop.name];
  const attribute = element.getAttribute(prop.attribute);
  const given =
    prop.control.kind === "boolean"
      ? typeof own === "boolean"
        ? own
        : attribute === null
          ? undefined
          : attribute !== "false"
      : attribute;
  const value = given ?? prop.control.default;
  return value === undefined ? undefined : attributeText(value);
}

/**
 * An element as a string: its tag, what it has for each property of its component that differs
 * from the component's own default (a snippet leaves those out), and its children with adjacent
 * text joined and empty text and the hidden empty span the frame draws for it left out.
 */
function canonical(node: Node): string {
  if (node.nodeType === 3) return (node as Text).data;
  const element = node as Element;
  const tag = element.localName;
  const entry = CATALOGUE.components.find((candidate) => candidate.tag === tag);
  const properties = (entry?.props ?? []).flatMap((prop) => {
    const value = effective(element, prop);
    const isDefault =
      prop.control.default !== undefined && value === attributeText(prop.control.default);
    return value === undefined || isDefault ? [] : [`${prop.attribute}=${JSON.stringify(value)}`];
  });
  const others = Array.from(element.attributes)
    .filter((attribute) => !entry?.props.some((prop) => prop.attribute === attribute.name))
    .map((attribute) => `${attribute.name}=${JSON.stringify(attribute.value)}`);
  const attributes = [...properties, ...others].sort();
  const hiddenEmpty =
    tag === "span" && element.hasAttribute("hidden") && element.childNodes.length <= 1;
  if (hiddenEmpty && element.textContent === "") return "";
  const inside = Array.from(element.childNodes, canonical).join("");
  return `<${[tag, ...attributes].join(" ")}>${inside}</${tag}>`;
}

function framesTree(state: SandboxState, entry: CatalogueEntry): string {
  const window = new Window({ settings: { disableJavaScriptEvaluation: true } });
  const root = window.document.createElement("div");
  const { element } = drawPreview(
    root as unknown as HTMLElement,
    entry,
    state,
    undefined,
    () => undefined,
    CATALOGUE,
  );
  return canonical(element);
}

// -- Reading each framework's snippet --------------------------------------------------------------

function documentOf(markup: string): { window: Window; body: Element } {
  const window = new Window({ settings: { disableJavaScriptEvaluation: true } });
  window.document.body.innerHTML = markup;
  return { window, body: window.document.body as unknown as Element };
}

function firstElement(body: Element, tag: string): Element {
  const found = body.querySelector(tag);
  if (found === null) throw new Error(`the snippet has no ${tag}`);
  return found;
}

/** The HTML snippet's markup, without the script that listens for events. */
function htmlTree(code: string, entry: CatalogueEntry): string {
  const { body } = documentOf(code.split("\n\n<script>")[0] ?? "");
  return canonical(firstElement(body, entry.tag));
}

/** A string, number or boolean expression of a template or a script, as its value. */
function evaluate(expression: string): string | number | boolean {
  return runInNewContext(`(${expression})`) as string | number | boolean;
}

// A private-use pair brackets the text an interpolation stands for, put back once the parser is done.
const OPEN = "";
const CLOSE = "";

/** A tag, with attribute values in quotes, which may hold `>` and `{{` as plain characters. */
const TAG = /<\/?[a-z][\w-]*(?:\s+[^\s"'=<>/]+(?:="[^"]*")?)*\s*\/?>/g;

/**
 * Takes each interpolation out of the text of markup, as the template compilers do: from `{{` to the
 * first `}}`, with or without space inside, whatever is between is an expression, and its value is
 * the text. An expression that is not a string literal is a snippet that does more than it says,
 * which these compilers would run, and fails here. Of the text that is left, Angular also reads `@`
 * and braces (control flow), so none may remain in it.
 */
function withoutInterpolations(
  markup: string,
  framework: "vue" | "angular",
): { markup: string; texts: string[] } {
  const texts: string[] = [];
  const inText = (text: string) => {
    const replaced = text.replace(/\{\{([\s\S]*?)\}\}/g, (_match, expression: string) => {
      if (!/^\s*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*$/.test(expression)) {
        throw new Error(`the template evaluates ${JSON.stringify(expression)}, which is not text`);
      }
      texts.push(String(evaluate(expression.trim())));
      return `${OPEN}${String(texts.length - 1)}${CLOSE}`;
    });
    if (replaced.includes("{{"))
      throw new Error(`an interpolation is not closed in ${JSON.stringify(text)}`);
    if (framework === "angular" && /[@{}]/.test(replaced)) {
      throw new Error(`Angular would read a block or an unclosed brace in ${JSON.stringify(text)}`);
    }
    return replaced;
  };
  let replaced = "";
  let from = 0;
  for (const tag of markup.matchAll(TAG)) {
    replaced += inText(markup.slice(from, tag.index)) + tag[0];
    from = tag.index + tag[0].length;
  }
  return { markup: replaced + inText(markup.slice(from)), texts };
}

/**
 * What these templates do with the whitespace of the markup: a text of nothing but whitespace that
 * has a line break in it, between elements, is dropped (Vue's condense and Angular's default drop
 * it; JSX does too). The snippets write whitespace that matters as an interpolation.
 */
function dropBreakingWhitespace(node: Node): void {
  for (const child of Array.from(node.childNodes)) {
    if (
      child.nodeType === 3 &&
      /^\s*$/.test((child as Text).data) &&
      (child as Text).data.includes("\n")
    ) {
      child.parentNode?.removeChild(child);
    } else {
      dropBreakingWhitespace(child);
    }
  }
}

function putTextBack(node: Node, texts: readonly string[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      const text = child as Text;
      text.data = text.data.replace(
        new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g"),
        (_match, index: string) => texts[Number(index)] ?? "",
      );
    } else putTextBack(child, texts);
  }
}

/** Reads a template's bindings as the framework would set them on the element it draws. */
function applyBindings(node: Node, framework: "vue" | "angular"): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    const entry = CATALOGUE.components.find((candidate) => candidate.tag === element.localName);
    for (const attribute of Array.from(element.attributes)) {
      const { name, value } = attribute;
      element.removeAttribute(name);
      const bound = (attributeName: string) => {
        const evaluated = evaluate(value);
        element.setAttribute(attributeName, attributeText(evaluated));
      };
      if (framework === "vue" && name.startsWith(":")) bound(name.slice(1));
      else if (framework === "vue" && name.startsWith("@")) continue;
      else if (framework === "angular" && name.startsWith("ng-attr-")) bound(name.slice(8));
      else if (framework === "angular" && name.startsWith("ng-bind-")) {
        // A property binding sets the property of that name, which the element reflects as its attribute.
        // The parser lowercases names, which Angular's does not.
        const prop = entry?.props.find(
          (candidate) => candidate.name.toLowerCase() === name.slice(8),
        );
        bound(prop?.attribute ?? name.slice(8));
      } else if (framework === "angular" && name.startsWith("ng-event-")) continue;
      else element.setAttribute(name, value);
    }
    applyBindings(element, framework);
  }
}

/** A tag closed by `/>`, which a parser of HTML takes as one left open, as the template's own does not. */
function withClosedTags(markup: string): string {
  return markup.replace(
    /<([a-z][\w-]*)((?:\s+[^\s"'=<>/]+(?:="[^"]*")?)*)\s*\/>/g,
    (_match, tag: string, attributes: string) => `<${tag}${attributes}></${tag}>`,
  );
}

function templateTree(markup: string, entry: CatalogueEntry, framework: "vue" | "angular") {
  const { markup: plain, texts } = withoutInterpolations(withClosedTags(markup), framework);
  const { body } = documentOf(plain);
  dropBreakingWhitespace(body);
  const element = firstElement(body, entry.tag);
  applyBindings(body, framework);
  putTextBack(body, texts);
  return canonical(element);
}

function vueTree(code: string, entry: CatalogueEntry): string {
  const template = /<template>\n([\s\S]*)\n<\/template>/.exec(code)?.[1] ?? "";
  return templateTree(template, entry, "vue");
}

function angularTree(code: string, entry: CatalogueEntry): string {
  const template = (code.split("\n\n// example.component.ts")[0] ?? "").replace(
    "<!-- example.component.html -->\n",
    "",
  );
  // A parser of HTML has no names with brackets or parentheses: they are carried as prefixes.
  const named = template
    .replace(/(\s)\[attr\.([\w-]+)\]=/g, "$1ng-attr-$2=")
    .replace(/(\s)\[([\w]+)\]=/g, "$1ng-bind-$2=")
    .replace(/(\s)\(([\w-]+)\)=/g, "$1ng-event-$2=");
  return templateTree(named, entry, "angular");
}

/** JSX is transformed as TypeScript does, and run with a factory that builds elements. */
function reactTree(code: string): string {
  const { window } = documentOf("");
  const source = code.startsWith("function Example")
    ? `${code}\nreturn Example();`
    : `return (${code});`;
  const { outputText } = ts.transpileModule(`function run(h) {\n${source}\n}`, {
    compilerOptions: { jsx: ts.JsxEmit.React, jsxFactory: "h", target: ts.ScriptTarget.ES2022 },
  });
  const build = (tag: string, props: Record<string, unknown> | null, ...children: unknown[]) => {
    const element = window.document.createElement(tag);
    for (const [name, value] of Object.entries(props ?? {})) {
      if (/^on[A-Za-z]/.test(name) && typeof value === "function") continue;
      element.setAttribute(name, attributeText(value as string | number | boolean));
    }
    const add = (child: unknown) => {
      if (Array.isArray(child)) child.forEach(add);
      else if (typeof child === "string") element.append(window.document.createTextNode(child));
      else if (child !== null && child !== undefined) element.append(child as never);
    };
    children.forEach(add);
    return element;
  };
  const run = runInNewContext(`${outputText}\nrun`) as (h: typeof build) => Element;
  return canonical(run(build));
}

const READERS: Readonly<Record<Framework, (code: string, entry: CatalogueEntry) => string>> = {
  html: htmlTree,
  react: reactTree,
  vue: vueTree,
  angular: angularTree,
};

// -- The tests ---------------------------------------------------------------------------------------

const HOSTS = [CARD, BUTTON, INPUT, DIALOG, ACCORDION, ACCORDION_ITEM];

// The 600 states of a framework are four tests of 150, so that none of them is long enough for a
// busy machine to hit the test timeout, and a failure names the part it is in.
const PARTS = 4;
const STATES_PER_PART = 150;

describe("every snippet, read as its framework reads it, makes the tree the frame draws", () => {
  for (const framework of ["html", "react", "vue", "angular"] as const) {
    for (let part = 0; part < PARTS; part += 1) {
      it(`${framework}: for ${String(STATES_PER_PART)} states built at random from the catalogue (part ${String(part + 1)} of ${String(PARTS)})`, () => {
        const next = generator(framework.length * 7_919 + part * 104_729);
        let checked = 0;
        let nested = 0;
        for (let iteration = 0; iteration < STATES_PER_PART; iteration += 1) {
          const entry = HOSTS[(part * STATES_PER_PART + iteration) % HOSTS.length] ?? CARD;
          const state = randomState(entry, next);
          if (state === undefined) continue;
          checked += 1;
          if (JSON.stringify(state.slots).includes('"children":[{')) nested += 1;
          const { code } = SNIPPET_WRITERS[framework](state, entry, CATALOGUE);
          const where = `part ${String(part + 1)}, iteration ${String(iteration)}: ${JSON.stringify(state)}\n${code}`;
          expect(READERS[framework](code, entry), where).toBe(framesTree(state, entry));
        }
        // The test is about trees: it must have made them, and deep ones.
        expect(checked).toBeGreaterThan(110);
        expect(nested).toBeGreaterThan(10);
      });
    }
  }
});
