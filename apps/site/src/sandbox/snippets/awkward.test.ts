import { describe, expect, it } from "vitest";
import { SNIPPET_WRITERS } from "./index.ts";
import { CARD, INPUT, stateOf } from "./fixtures.ts";

// Text that means something in more than one syntax: quotes of each kind, angle brackets, an
// ampersand and an entity, braces and a template's double braces, a backtick, a template literal's
// placeholder, a backslash, and Angular's control flow.
const VALUE = "He said \"hi\" & <b>{{x}}</b> 'q' `t` ${y} \\ end";
const TEXT = "5 < 6 && 7 > 3 {{ a }} } @if (x) { y } `z` &amp; end";
const STATE = stateOf("idg-card", { heading: VALUE }, TEXT);

describe("awkward characters in a value and in the slot's text", () => {
  it("are entities in HTML", () => {
    expect(SNIPPET_WRITERS.html(STATE, CARD).code).toBe(
      [
        "<idg-card",
        "  heading=\"He said &quot;hi&quot; &amp; <b>{{x}}</b> 'q' `t` ${y} \\ end\"",
        ">5 &lt; 6 &amp;&amp; 7 &gt; 3 {{ a }} } @if (x) { y } `z` &amp;amp; end</idg-card>",
      ].join("\n"),
    );
  });

  it("are strings of a script in JSX, where the attribute or the text is not plain", () => {
    expect(SNIPPET_WRITERS.react(STATE, CARD).code).toBe(
      [
        "<idg-card",
        '  heading={"He said \\"hi\\" & <b>{{x}}</b> \'q\' `t` ${y} \\\\ end"}',
        '>{"5 < 6 && 7 > 3 {{ a }} } @if (x) { y } `z` &amp; end"}</idg-card>',
      ].join("\n"),
    );
  });

  it("are entities in a Vue attribute and a string inside the interpolation of its text", () => {
    expect(SNIPPET_WRITERS.vue(STATE, CARD).code).toBe(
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
    const [template] = SNIPPET_WRITERS.angular(STATE, CARD).code.split("\n\n");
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
    expect(SNIPPET_WRITERS.html(state, CARD).code).toBe(
      '<idg-card heading="a\nb\tc&#13;d&#1;">line one\nline two</idg-card>',
    );
  });

  it("are escapes of a string in the frameworks that indent", () => {
    expect(SNIPPET_WRITERS.react(state, CARD).code).toBe(
      '<idg-card heading={"a\\nb\\tc\\rd\\u0001"}>{"line one\\nline two"}</idg-card>',
    );
    expect(SNIPPET_WRITERS.vue(state, CARD).code).toBe(
      "<template>\n  <idg-card :heading=\"'a\\nb\\tc\\rd\\u0001'\">{{ 'line one\\nline two' }}</idg-card>\n</template>",
    );
    expect(SNIPPET_WRITERS.angular(state, CARD).code.split("\n\n")[0]).toBe(
      "<!-- example.component.html -->\n<idg-card\n  [attr.heading]=\"'a\\nb\\tc\\rd\\u0001'\"\n>{{ 'line one\\nline two' }}</idg-card>",
    );
  });
});

describe("whitespace a template would trim or condense", () => {
  it("is kept by a string in Vue and Angular and written as it is in HTML and JSX", () => {
    const state = stateOf("idg-card", {}, " two  spaces ");
    expect(SNIPPET_WRITERS.html(state, CARD).code).toBe("<idg-card> two  spaces </idg-card>");
    expect(SNIPPET_WRITERS.react(state, CARD).code).toBe("<idg-card> two  spaces </idg-card>");
    expect(SNIPPET_WRITERS.vue(state, CARD).code).toBe(
      "<template>\n  <idg-card>{{ ' two  spaces ' }}</idg-card>\n</template>",
    );
    expect(SNIPPET_WRITERS.angular(state, CARD).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card>{{ ' two ${BACKSLASH_U}0020spaces ' }}</idg-card>`,
    );
  });
});

describe("a run of spaces in Angular's text", () => {
  it("keeps all but the first of each as an escape of the string, as the compiler condenses a run of them even inside braces", () => {
    const state = stateOf("idg-card", {}, "a    b {{ c }}   d");
    expect(SNIPPET_WRITERS.angular(state, CARD).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card>{{ 'a ${BACKSLASH_U}0020${BACKSLASH_U}0020${BACKSLASH_U}0020b ${BACKSLASH_U}007B${BACKSLASH_U}007B c ${BACKSLASH_U}007D${BACKSLASH_U}007D ${BACKSLASH_U}0020${BACKSLASH_U}0020d' }}</idg-card>`,
    );
  });
});

describe("non-text values", () => {
  it("writes an astral character whole and a lone surrogate as a code unit", () => {
    const state = stateOf("idg-card", { heading: "ok \u{1F600}" }, "\uD800");
    expect(SNIPPET_WRITERS.react(state, CARD).code).toBe(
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
    expect(SNIPPET_WRITERS.vue(state, CARD).code).toBe(
      "<template>\n  <idg-card>5 &lt; 6 &amp; 7 &gt; 3</idg-card>\n</template>",
    );
  });
});

describe("a quote with a control in an attribute", () => {
  const state = stateOf("idg-card", { heading: 'say "x" & y\u0001' });

  it("is a string whose quote and ampersand are entities, in Vue and Angular", () => {
    expect(SNIPPET_WRITERS.vue(state, CARD).code).toBe(
      `<template>\n  <idg-card :heading="'say &quot;x&quot; &amp; y${BACKSLASH_U}0001'" />\n</template>`,
    );
    expect(SNIPPET_WRITERS.angular(state, CARD).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card [attr.heading]="'say &quot;x&quot; &amp; y${BACKSLASH_U}0001'"></idg-card>`,
    );
  });
});

describe.each(UNREPRESENTABLE)("$name", ({ raw, code }) => {
  const state = stateOf("idg-card", { heading: raw }, raw);
  const written = `a${BACKSLASH_U}${code}b`;

  it("is a code unit of a string in Vue and in Angular, in an attribute and in text", () => {
    expect(SNIPPET_WRITERS.vue(state, CARD).code).toBe(
      `<template>\n  <idg-card :heading="'${written}'">{{ '${written}' }}</idg-card>\n</template>`,
    );
    expect(SNIPPET_WRITERS.angular(state, CARD).code.split("\n\n")[0]).toBe(
      `<!-- example.component.html -->\n<idg-card [attr.heading]="'${written}'">{{ '${written}' }}</idg-card>`,
    );
  });
});

describe("the names the HTML snippet's script writes", () => {
  it("are string literals, with their quotes escaped", () => {
    const hostile = { ...INPUT, tag: 'idg-x"y', events: [{ name: 'idg"Change', detail: "void" }] };
    const [, script] = SNIPPET_WRITERS.html(stateOf(hostile.tag), hostile).code.split("\n\n");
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
