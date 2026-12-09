import { describe, expect, it } from "vitest";
import type { Catalogue } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { BUTTON, CARD, CATALOGUE } from "./fixtures.ts";
import { SNIPPET_WRITERS } from "./index.ts";
import { WRAPPED_TEXT_NOTE } from "./model.ts";

const element = (
  tag: string,
  props: Record<string, string | number | boolean>,
  ...children: unknown[]
) => ({
  tag,
  props,
  children,
});

// A card with its default slot's text and elements, text in a named slot and an element in another.
const STATE = {
  tag: "idg-card",
  props: { heading: "Plans" },
  slots: {
    "": [
      "Pick <one> of ",
      element("strong", {}, "three"),
      element("br", {}),
      element("ul", {}, element("li", {}, "A & B")),
    ],
    header: ["New"],
    footer: [element("idg-button", { variant: "danger", fullWidth: true }, "Go")],
  },
} as unknown as SandboxState;

const write = (framework: keyof typeof SNIPPET_WRITERS, state = STATE, catalogue = CATALOGUE) =>
  SNIPPET_WRITERS[framework](state, CARD, catalogue);

describe("the snippets of slot content with named slots and elements", () => {
  it("writes HTML as the parser reads it: slots by their attribute, elements and text inline", () => {
    expect(write("html").code).toBe(
      '<idg-card\n  heading="Plans"\n>Pick &lt;one&gt; of <strong>three</strong><br><ul><li>A &amp; B</li></ul>' +
        '<idg-button slot="footer" variant="danger" full-width>Go</idg-button><span slot="header">New</span></idg-card>',
    );
  });

  it("writes JSX with strings for what is not plain, and a block of elements alone one to a line", () => {
    expect(write("react").code).toBe(
      '<idg-card\n  heading="Plans"\n>{"Pick <one> of "}<strong>three</strong><br /><ul>\n  <li>{"A & B"}</li>\n</ul>' +
        '<idg-button slot="footer" variant="danger" full-width>Go</idg-button><span slot="header">New</span></idg-card>',
    );
  });

  it("writes a Vue template with the text it would change as interpolations and flags as bindings", () => {
    expect(write("vue").code).toBe(
      "<template>\n  <idg-card\n    heading=\"Plans\"\n  >{{ 'Pick \\u003Cone\\u003E of ' }}<strong>three</strong><br /><ul>\n    <li>A &amp; B</li>\n  </ul>" +
        '<idg-button slot="footer" variant="danger" :full-width="true">Go</idg-button><span slot="header">New</span></idg-card>\n</template>',
    );
  });

  it("writes an Angular template with the properties of the elements inside bound by name", () => {
    expect(write("angular").code.split("\n\n")[0]).toBe(
      "<!-- example.component.html -->\n<idg-card\n  heading=\"Plans\"\n>{{ 'Pick \\u003Cone\\u003E of ' }}<strong>three</strong><br><ul>\n  <li>{{ 'A \\u0026 B' }}</li>\n</ul>" +
        '<idg-button slot="footer" variant="danger" [fullWidth]="true">Go</idg-button><span slot="header">New</span></idg-card>',
    );
  });

  it("says in every framework that the text of a named slot is written in a span", () => {
    for (const framework of ["html", "react", "vue", "angular"] as const) {
      expect(write(framework).notes, framework).toContain(WRAPPED_TEXT_NOTE);
    }
    const without = { ...STATE, slots: { "": ["Body"] } };
    for (const framework of ["html", "react", "vue", "angular"] as const) {
      expect(write(framework, without).notes, framework).not.toContain(WRAPPED_TEXT_NOTE);
    }
  });

  it("writes the slots in the catalogue's order, whatever the order of the state's", () => {
    const reversed = {
      ...STATE,
      props: {},
      slots: { header: ["H"], "": ["B"] },
    } as unknown as SandboxState;
    expect(write("html", reversed).code).toBe('<idg-card>B<span slot="header">H</span></idg-card>');
  });

  it("writes an element in a named slot with the slot attribute first, a void one without a closing tag", () => {
    const state = {
      tag: "idg-card",
      props: {},
      slots: { header: [element("br", {}), element("em", {}, "x")] },
    } as unknown as SandboxState;
    expect(write("html", state).code).toBe(
      '<idg-card><br slot="header"><em slot="header">x</em></idg-card>',
    );
    expect(write("react", state).code).toBe(
      '<idg-card>\n  <br slot="header" />\n  <em slot="header">x</em>\n</idg-card>',
    );
    expect(write("angular", state).code.split("\n\n")[0]).toBe(
      '<!-- example.component.html -->\n<idg-card>\n  <br slot="header">\n  <em slot="header">x</em>\n</idg-card>',
    );
  });

  it("writes an empty text of the default slot as nothing, as the preview draws it", () => {
    const state = {
      tag: "idg-card",
      props: {},
      slots: { "": [""] },
    } as unknown as SandboxState;
    expect(write("html", state).code).toBe("<idg-card></idg-card>");
    expect(write("react", state).notes).not.toContain(WRAPPED_TEXT_NOTE);
  });

  it("closes an empty element as each framework does: `/>` in JSX and Vue, a closing tag in HTML and Angular", () => {
    const state = {
      tag: "idg-card",
      props: {},
      slots: { header: [element("idg-icon", { name: "star" })] },
    } as unknown as SandboxState;
    expect(write("html", state).code).toBe(
      '<idg-card><idg-icon slot="header" name="star"></idg-icon></idg-card>',
    );
    expect(write("react", state).code).toBe(
      '<idg-card>\n  <idg-icon slot="header" name="star" />\n</idg-card>',
    );
    expect(write("vue", state).code).toBe(
      '<template>\n  <idg-card>\n    <idg-icon slot="header" name="star" />\n  </idg-card>\n</template>',
    );
  });

  // The names Angular maps to another property are written as attributes on an element in a slot
  // as they are on the one the snippet is of.
  it("writes a property of an element in a slot by the rules of the top element, Angular's remapped names too", () => {
    const entry = {
      ...BUTTON,
      props: [
        {
          name: "readonly",
          attribute: "readonly",
          description: "",
          control: { kind: "boolean", default: false },
        },
        { name: "depth", attribute: "depth", description: "", control: { kind: "number" } },
        { name: "tabindex", attribute: "tabindex", description: "", control: { kind: "number" } },
      ],
    } as const;
    const catalogue: Catalogue = {
      components: [CARD, ...CATALOGUE.components.filter((c) => c.tag !== "idg-button"), entry],
    };
    const state = {
      tag: "idg-card",
      props: {},
      slots: { "": [element("idg-button", { readonly: true, depth: 3, tabindex: 2 }, "Go")] },
    } as unknown as SandboxState;
    const code = (framework: keyof typeof SNIPPET_WRITERS) =>
      write(framework, state, catalogue).code;
    expect(code("html")).toContain('<idg-button readonly depth="3" tabindex="2">Go</idg-button>');
    expect(code("angular")).toContain(
      '<idg-button readonly [depth]="3" tabindex="2">Go</idg-button>',
    );
    expect(code("vue")).toContain(
      '<idg-button :readonly="true" :depth="3" :tabindex="2">Go</idg-button>',
    );
    expect(code("react")).toContain("<idg-button readonly depth={3} tabindex={2}>Go</idg-button>");
  });
});

describe("an empty text in a named slot", () => {
  // The frame draws it as a hidden empty span with the slot's name, which the card counts as content
  // there; a snippet that left it out would draw a card without that region.
  const state = {
    tag: "idg-card",
    props: {},
    slots: { header: [""] },
  } as unknown as SandboxState;

  it.each([
    ["html", '<idg-card><span slot="header" hidden></span></idg-card>'],
    ["react", '<idg-card>\n  <span slot="header" hidden />\n</idg-card>'],
  ] as const)("is written as the hidden span the frame draws, in %s", (framework, code) => {
    expect(write(framework, state).code).toBe(code);
  });

  it("is written as that span in Vue and Angular", () => {
    expect(write("vue", state).code).toContain('<span slot="header" :hidden="true" />');
    expect(write("angular", state).code).toContain('<span slot="header" [hidden]="true"></span>');
  });
});
