import { describe, expect, it } from "vitest";
import { SNIPPET_WRITERS } from "./index.ts";
import { checkState } from "../state.ts";
import { CARD, INPUT, stateOf, CATALOGUE } from "./fixtures.ts";
import type { SandboxState } from "../state.ts";

// Text that means something in more than one syntax: quotes of each kind, angle brackets, an
// ampersand and an entity, braces and a template's double braces, a backtick, a template literal's
// placeholder, a backslash, and Angular's control flow.
const VALUE = "He said \"hi\" & <b>{{x}}</b> 'q' `t` ${y} \\ end";
const TEXT = "5 < 6 && 7 > 3 {{ a }} } @if (x) { y } `z` &amp; end";
const STATE = stateOf("idg-card", { heading: VALUE }, TEXT);

describe("awkward characters in a value and in the slot's text", () => {
  it("are entities in HTML", () => {
    expect(SNIPPET_WRITERS.html(STATE, CARD, CATALOGUE).code).toBe(
      [
        "<idg-card",
        "  heading=\"He said &quot;hi&quot; &amp; <b>{{x}}</b> 'q' `t` ${y} \\ end\"",
        ">5 &lt; 6 &amp;&amp; 7 &gt; 3 {{ a }} } @if (x) { y } `z` &amp;amp; end</idg-card>",
      ].join("\n"),
    );
  });

  it("are strings of a script in JSX, where the attribute or the text is not plain", () => {
    expect(SNIPPET_WRITERS.react(STATE, CARD, CATALOGUE).code).toBe(
      [
        "<idg-card",
        '  heading={"He said \\"hi\\" & <b>{{x}}</b> \'q\' `t` ${y} \\\\ end"}',
        '>{"5 < 6 && 7 > 3 {{ a }} } @if (x) { y } `z` &amp; end"}</idg-card>',
      ].join("\n"),
    );
  });

  it("are entities in a Vue attribute and a string inside the interpolation of its text", () => {
    expect(SNIPPET_WRITERS.vue(STATE, CARD, CATALOGUE).code).toBe(
      [
        "<template>",
        "  <idg-card",
        "    heading=\"He said &quot;hi&quot; &amp; <b>{{x}}</b> 'q' `t` ${y} \\ end\"",
        "  >{{ '5 \\u003C 6 \\u0026\\u0026 7 \\u003E 3 \\u007B\\u007B a \\u007D\\u007D \\u007D \\u0040if (x) \\u007B y \\u007D `z` \\u0026amp; end' }}</idg-card>",
        "</template>",
      ].join("\n"),
    );
  });

  it("are a bound string in an Angular attribute and a string inside the interpolation of its text", () => {
    const [template] = SNIPPET_WRITERS.angular(STATE, CARD, CATALOGUE).code.split("\n\n");
    expect(template).toBe(
      [
        "<!-- example.component.html -->",
        "<idg-card",
        "  [attr.heading]=\"'He said &quot;hi&quot; &amp; <b>{{x}}</b> \\'q\\' `t` ${y} \\\\ end'\"",
        ">{{ '5 \\u003C 6 \\u0026\\u0026 7 \\u003E 3 \\u007B\\u007B a \\u007D\\u007D \\u007D \\u0040if (x) \\u007B y \\u007D `z` \\u0026amp; end' }}</idg-card>",
      ].join("\n"),
    );
  });
});

describe("controls and breaks in a value", () => {
  const state = stateOf("idg-card", { heading: "a\nb\tc\rd\u0001" }, "line one\nline two");

  it("stay in HTML where a parser keeps them, and are character references where it would change them", () => {
    expect(SNIPPET_WRITERS.html(state, CARD, CATALOGUE).code).toBe(
      '<idg-card heading="a\nb\tc&#13;d&#1;">line one\nline two</idg-card>',
    );
  });

  it("are escapes of a string in the frameworks that indent", () => {
    expect(SNIPPET_WRITERS.react(state, CARD, CATALOGUE).code).toBe(
      '<idg-card heading={"a\\nb\\tc\\rd\\u0001"}>{"line one\\nline two"}</idg-card>',
    );
    expect(SNIPPET_WRITERS.vue(state, CARD, CATALOGUE).code).toBe(
      "<template>\n  <idg-card :heading=\"'a\\nb\\tc\\rd\\u0001'\">{{ 'line one\\nline two' }}</idg-card>\n</template>",
    );
    expect(SNIPPET_WRITERS.angular(state, CARD, CATALOGUE).code.split("\n\n")[0]).toBe(
      "<!-- example.component.html -->\n<idg-card\n  [attr.heading]=\"'a\\nb\\tc\\rd\\u0001'\"\n>{{ 'line one\\nline two' }}</idg-card>",
    );
  });
});

describe("whitespace a template would trim or condense", () => {
  it("is kept by a string in Vue and Angular and written as it is in HTML and JSX", () => {
    const state = stateOf("idg-card", {}, " two  spaces ");
    expect(SNIPPET_WRITERS.html(state, CARD, CATALOGUE).code).toBe(
      "<idg-card> two  spaces </idg-card>",
    );
    expect(SNIPPET_WRITERS.react(state, CARD, CATALOGUE).code).toBe(
      "<idg-card> two  spaces </idg-card>",
    );
    expect(SNIPPET_WRITERS.vue(state, CARD, CATALOGUE).code).toBe(
      "<template>\n  <idg-card>{{ ' two  spaces ' }}</idg-card>\n</template>",
    );
    expect(SNIPPET_WRITERS.angular(state, CARD, CATALOGUE).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card>{{ ' two ${BACKSLASH_U}0020spaces ' }}</idg-card>`,
    );
  });
});

describe("a run of spaces in Angular's text", () => {
  it("keeps all but the first of each as an escape of the string, as the compiler condenses a run of them even inside braces", () => {
    const state = stateOf("idg-card", {}, "a    b {{ c }}   d");
    expect(SNIPPET_WRITERS.angular(state, CARD, CATALOGUE).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card>{{ 'a ${BACKSLASH_U}0020${BACKSLASH_U}0020${BACKSLASH_U}0020b ${BACKSLASH_U}007B${BACKSLASH_U}007B c ${BACKSLASH_U}007D${BACKSLASH_U}007D ${BACKSLASH_U}0020${BACKSLASH_U}0020d' }}</idg-card>`,
    );
  });
});

// The characters Angular's compiler condenses when two or more are in a row, each by its code, and the
// ones next to them that it keeps: a range is held at both of its ends and just past them.
const CONDENSED = [
  0x20, 0x1680, 0x180e, 0x2000, 0x2001, 0x2005, 0x200a, 0x202f, 0x205f, 0x3000, 0xfeff,
];
const KEPT = [0xa0, 0x1fff, 0x200b, 0x2010, 0x2060, 0x3001, 0xfefe];

describe("a run of the spaces Angular condenses", () => {
  function written(text: string): string {
    return (
      SNIPPET_WRITERS.angular(stateOf("idg-card", {}, text), CARD, CATALOGUE).code.split(
        "\n\n",
      )[0] ?? ""
    );
  }

  it.each(CONDENSED.map((code) => [code.toString(16).toUpperCase(), code] as const))(
    "keeps a run of U+%s, all but the first as an escape",
    (_name, code) => {
      const space = String.fromCharCode(code);
      const escape = `${BACKSLASH_U}${code.toString(16).toUpperCase().padStart(4, "0")}`;
      expect(written(`a${space}${space}b`)).toBe(
        `<!-- example.component.html -->\n<idg-card>{{ 'a${space}${escape}b' }}</idg-card>`,
      );
    },
  );

  it("keeps a run of different ones, each but the first as an escape", () => {
    expect(written("a \u3000\u2003b")).toBe(
      `<!-- example.component.html -->\n<idg-card>{{ 'a ${BACKSLASH_U}3000${BACKSLASH_U}2003b' }}</idg-card>`,
    );
  });

  it.each(KEPT.map((code) => [code.toString(16).toUpperCase(), code] as const))(
    "leaves a run of U+%s as it is, which the compiler keeps",
    (_name, code) => {
      const space = String.fromCharCode(code);
      expect(written(`a${space}${space}b`)).not.toContain(
        `${BACKSLASH_U}${code.toString(16).toUpperCase().padStart(4, "0")}`,
      );
    },
  );
});

describe("what HTML cannot carry", () => {
  const note = (state: SandboxState) => SNIPPET_WRITERS.html(state, CARD, CATALOGUE).notes;
  const element = (tag: string, props: Record<string, string>, ...children: string[]) => ({
    tag,
    props,
    children,
  });

  it.each([
    ["a NUL in the text", stateOf("idg-card", {}, "a\0b")],
    ["a NUL in a property", stateOf("idg-card", { heading: "a\0b" }, "")],
    [
      "a NUL in the text of an element",
      { tag: "idg-card", props: {}, slots: { "": [element("strong", {}, "a\0b")] } },
    ],
    [
      "a NUL in a property of an element",
      { tag: "idg-card", props: {}, slots: { "": [element("idg-link", { href: "a\0b" })] } },
    ],
    [
      "a NUL in the text of a named slot",
      { tag: "idg-card", props: {}, slots: { header: ["a\0b"] } },
    ],
  ])("tells, with %s, that the element would not hold what is set", (_name, state) => {
    expect(note(state).filter((line) => line.includes("cannot carry"))).toEqual([
      expect.stringContaining("HTML cannot carry a NUL"),
    ]);
  });

  it.each([
    ["plain text", stateOf("idg-card", { heading: "Hello" }, "Body")],
    ["a pair of surrogates", stateOf("idg-card", {}, "ok \u{1F600}")],
    ["a tab and a newline", stateOf("idg-card", {}, "a\tb\nc")],
  ])("says nothing of %s", (_name, state) => {
    expect(note(state)).toEqual([]);
  });

  it("says nothing in the snippets of the frameworks, which write it as an escape", () => {
    const state = stateOf("idg-card", {}, "a\0b");
    for (const writer of [SNIPPET_WRITERS.react, SNIPPET_WRITERS.vue]) {
      expect(writer(state, CARD, CATALOGUE).notes.join(" ")).not.toContain("cannot carry");
    }
  });

  // A lone surrogate is not text, and the sandbox never holds one: it refuses it in a property, in
  // the text of a slot and in the text of an element inside one, so the note has no case for it.
  it.each([
    ["a property", { tag: "idg-card", props: { heading: "a\uD800" }, slots: {} }],
    ["the text of a slot", { tag: "idg-card", props: {}, slots: { "": ["a\uDC00b"] } }],
    [
      "the text of an element in a slot",
      { tag: "idg-card", props: {}, slots: { "": [element("em", {}, "a\uD800")] } },
    ],
    [
      "a property of an element in a slot",
      { tag: "idg-card", props: {}, slots: { "": [element("idg-link", { href: "\uD800" })] } },
    ],
  ])("is never given a lone surrogate in %s, which the state refuses", (_name, state) => {
    expect(checkState(state, CATALOGUE)).toBeUndefined();
  });
});

describe("non-text values", () => {
  it("writes an astral character whole and a lone surrogate as a code unit", () => {
    const state = stateOf("idg-card", { heading: "ok \u{1F600}" }, "\uD800");
    expect(SNIPPET_WRITERS.react(state, CARD, CATALOGUE).code).toBe(
      '<idg-card heading="ok \u{1F600}">{"\\uD800"}</idg-card>',
    );
  });
});

// What a value holds that the first text above does not reach: a template takes plain text as it
// is, with its angle brackets and ampersand as entities; a quote together with a control in a
// string bound in an attribute; the characters a template cannot carry raw; and the names the HTML
// snippet's script writes into string literals.
const BACKSLASH_U = "\\" + "u";
// Each alone, as a pattern that lets one through is held only by a value that has the other not.
const UNREPRESENTABLE = [
  { name: "a lone surrogate", raw: `a${String.fromCharCode(0xd800)}b`, code: "D800" },
  { name: "a line separator", raw: `a${String.fromCharCode(0x2028)}b`, code: "2028" },
  { name: "a paragraph separator", raw: `a${String.fromCharCode(0x2029)}b`, code: "2029" },
] as const;

describe("text a template takes as it is", () => {
  it("has its angle brackets and ampersand written as entities in Vue", () => {
    const state = stateOf("idg-card", {}, "5 < 6 & 7 > 3");
    expect(SNIPPET_WRITERS.vue(state, CARD, CATALOGUE).code).toBe(
      "<template>\n  <idg-card>5 &lt; 6 &amp; 7 &gt; 3</idg-card>\n</template>",
    );
  });
});

describe("a quote with a control in an attribute", () => {
  const state = stateOf("idg-card", { heading: 'say "x" & y\u0001' });

  it("is a string whose quote and ampersand are entities, in Vue and Angular", () => {
    expect(SNIPPET_WRITERS.vue(state, CARD, CATALOGUE).code).toBe(
      `<template>\n  <idg-card :heading="'say &quot;x&quot; &amp; y${BACKSLASH_U}0001'" />\n</template>`,
    );
    expect(SNIPPET_WRITERS.angular(state, CARD, CATALOGUE).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card [attr.heading]="'say &quot;x&quot; &amp; y${BACKSLASH_U}0001'"></idg-card>`,
    );
  });
});

describe.each(UNREPRESENTABLE)("$name", ({ raw, code }) => {
  const state = stateOf("idg-card", { heading: raw }, raw);
  const written = `a${BACKSLASH_U}${code}b`;

  it("is a code unit of a string in Vue and in Angular, in an attribute and in text", () => {
    expect(SNIPPET_WRITERS.vue(state, CARD, CATALOGUE).code).toBe(
      `<template>\n  <idg-card :heading="'${written}'">{{ '${written}' }}</idg-card>\n</template>`,
    );
    expect(SNIPPET_WRITERS.angular(state, CARD, CATALOGUE).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card [attr.heading]="'${written}'">{{ '${written}' }}</idg-card>`,
    );
  });
});

describe("the names the HTML snippet's script writes", () => {
  it("are string literals, with their quotes escaped", () => {
    const hostile = { ...INPUT, tag: 'idg-x"y', events: [{ name: 'idg"Change', detail: "void" }] };
    const [, script] = SNIPPET_WRITERS.html(stateOf(hostile.tag), hostile, CATALOGUE).code.split(
      "\n\n",
    );
    expect(script).toBe(
      [
        "<script>",
        '  const element = document.querySelector("idg-x\\"y");',
        '  element.addEventListener("idg\\"Change", (event) => {',
        "    console.log(event);",
        "  });",
        "</script>",
      ].join("\n"),
    );
  });
});
