import { describe, expect, it } from "vitest";
import { SNIPPET_WRITERS } from "./index.ts";
import { CARD, stateOf } from "./fixtures.ts";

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
      "<!-- example.component.html -->\n<idg-card>{{ ' two  spaces ' }}</idg-card>",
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
