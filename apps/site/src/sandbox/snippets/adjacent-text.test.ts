import { describe, expect, it } from "vitest";
import type { SandboxState } from "../state.ts";
import { CARD, CATALOGUE } from "./fixtures.ts";
import { SNIPPET_WRITERS } from "./index.ts";
import { snippetModel } from "./model.ts";

// Two texts side by side are one text to a template, which reads the delimiters of the whole: a `{`
// at the end of one and a `{ 7 * 7 }}` at the start of the next would be an expression Vue runs.
// No writer is given two texts to join, and what each writes for a text is read the same beside
// anything.

const PAIRS: readonly (readonly string[])[] = [
  ["{", "{ 7 * 7 }}"],
  ["{{", " 7 * 7 }}"],
  ["x{", "  y"],
  ["{{x}}"],
  ["{", "{x}}"],
  ["a{", "{b}", "}c"],
  ["@", "if (x) {"],
  ["<", "b>"],
  ["&", "amp;"],
  ["&#", "60;"],
];

const state = (children: unknown[], where: "default" | "element"): SandboxState =>
  ({
    tag: "idg-card",
    props: {},
    slots: {
      "": where === "default" ? children : [{ tag: "strong", props: {}, children }],
    },
  }) as unknown as SandboxState;

/** Every interpolation a writer wrote on purpose: an expression of one string literal. */
const INTENDED = /\{\{ '(?:[^'\\]|\\.)*' \}\}/g;

describe("texts side by side", () => {
  for (const where of ["default", "element"] as const) {
    for (const pair of PAIRS) {
      const label = `${JSON.stringify(pair)} in ${where === "default" ? "the default slot" : "an element"}`;

      it(`are one text in the model: ${label}`, () => {
        const model = snippetModel(state([...pair], where), CARD, CATALOGUE);
        const texts = (nodes: typeof model.content): string[] =>
          nodes.flatMap((node) => (node.kind === "text" ? [node.text] : texts(node.children)));
        expect(texts(model.content)).toEqual([pair.join("")]);
      });

      for (const framework of ["vue", "angular"] as const) {
        it(`write no interpolation but the ones meant in ${framework}: ${label}`, () => {
          const { code } = SNIPPET_WRITERS[framework](state([...pair], where), CARD, CATALOGUE);
          const template = code.split("\n\n")[0] ?? "";
          expect(template.replace(INTENDED, "")).not.toContain("{{");
        });
      }
    }
  }

  it("are kept apart in a named slot, where each is the span of its own", () => {
    const named = {
      tag: "idg-card",
      props: {},
      slots: { header: ["{", "{ 7 * 7 }}"] },
    } as unknown as SandboxState;
    const { code } = SNIPPET_WRITERS.vue(named, CARD, CATALOGUE);
    expect(code).toContain("<span slot=\"header\">{{ '\\u007B' }}</span>");
    expect(code).toContain("<span slot=\"header\">{{ '\\u007B 7 * 7 \\u007D\\u007D' }}</span>");
  });
});
