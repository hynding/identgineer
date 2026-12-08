import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import type { CatalogueEntry } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { BUTTON, CARD, DIALOG, INPUT } from "./fixtures.ts";
import { htmlSnippet } from "./html.ts";
import { snippetModel } from "./model.ts";

// What a visitor pastes is what a browser's parser reads, so every snippet is read back by one: the
// same tag, the same attributes with the same values and the same text, whatever the state holds.

/** A small seeded generator, so a failure names the iteration that can be run again. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

// Characters that mean something in markup, in quotes, in templates and to a parser's
// normalisation: no NUL, which no markup can carry.
const ALPHABET = [
  ..."ab Z09-_.,:;!?/+=*#%()[]|~^".split(""),
  ...["&", "<", ">", '"', "'", "`", "{", "}", "@", "$", "\\", "\n", "\t", "\r", "\u0001", "\u007F"],
  ...[
    "\u0085",
    "\u00A0",
    "\u2028",
    "\u2029",
    "\uFEFF",
    "\u{1F600}",
    "\uD800",
    "&amp;",
    "&#60;",
    "{{ x }}",
  ],
  ...["</idg-card>", "<script>", "<!--", "-->", "]]>", "\u0000".replace("\u0000", "¶")],
];

function randomText(next: () => number): string {
  const length = Math.floor(next() * 12);
  let text = "";
  for (let index = 0; index < length; index += 1) {
    text += ALPHABET[Math.floor(next() * ALPHABET.length)] ?? "";
  }
  return text;
}

function randomState(entry: CatalogueEntry, next: () => number): SandboxState {
  const props: Record<string, string | number | boolean> = {};
  for (const prop of entry.props) {
    if (next() < 0.4) continue;
    switch (prop.control.kind) {
      case "boolean":
        props[prop.name] = next() < 0.5;
        break;
      case "number":
        props[prop.name] = Math.round((next() - 0.5) * 2_000) / 8;
        break;
      case "choice":
        props[prop.name] =
          prop.control.options[Math.floor(next() * prop.control.options.length)] ?? "";
        break;
      case "text":
        props[prop.name] = randomText(next);
    }
  }
  return { tag: entry.tag, props, slot: entry.defaultSlot && next() < 0.7 ? randomText(next) : "" };
}

function parsedElement(markup: string, tag: string): Element {
  const window = new Window({ settings: { disableJavaScriptEvaluation: true } });
  window.document.body.innerHTML = markup;
  const element = window.document.body.querySelector(tag);
  if (element === null) throw new Error(`the snippet has no ${tag}`);
  return element as unknown as Element;
}

describe("the HTML snippet read back by a parser", () => {
  const entries = [BUTTON, INPUT, DIALOG, CARD];
  const next = generator(20_260);

  it("gives the tag, the attributes and the text it was written from, for 1000 states", () => {
    for (let iteration = 0; iteration < 1_000; iteration += 1) {
      const entry = entries[iteration % entries.length] ?? BUTTON;
      const state = randomState(entry, next);
      const model = snippetModel(state, entry);
      const { code } = htmlSnippet(state, entry);
      const element = parsedElement(code.split("\n\n<script>")[0] ?? "", entry.tag);
      const attributes = Object.fromEntries(
        Array.from(element.attributes, (attribute) => [attribute.name, attribute.value]),
      );
      const expected = Object.fromEntries(
        model.props.map((prop) => [
          prop.attribute,
          prop.value.kind === "flag" ? "" : prop.value.text,
        ]),
      );
      const where = `iteration ${String(iteration)}: ${JSON.stringify(state)}`;
      expect(element.tagName.toLowerCase(), where).toBe(entry.tag);
      expect(attributes, where).toEqual(expected);
      expect(element.textContent, where).toBe(state.slot);
    }
  });
});
