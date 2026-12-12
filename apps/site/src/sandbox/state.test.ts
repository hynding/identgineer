import { describe, expect, it } from "vitest";
import {
  SANDBOX_LIMITS,
  type Catalogue,
  type CatalogueEntry,
  type PropValue,
} from "./catalogue.ts";
import { blockOf, newBlock, type BlockEdit } from "./slot-blocks.ts";
import {
  CONTENT_LIMITS,
  ELEMENTS,
  SLOT_CONTENT,
  TEXT,
  propsOfElement,
  type SlotContent,
  type SlotNode,
} from "./slot-content.ts";
import {
  checkState,
  decodeState,
  encodeState,
  onlyTextChanged,
  startState,
  tryEdit,
  type SandboxState,
  type StateEdit,
} from "./state.ts";
import { BUTTON, CATALOGUE, ICON } from "./test-catalogue.ts";

const state = (
  props: SandboxState["props"],
  slots: SlotContent = {},
  tag = "idg-button",
): SandboxState => ({
  tag,
  props: Object.assign(Object.create(null) as object, props),
  slots: Object.assign(Object.create(null) as object, slots),
});

const element = (tag: string, props: Record<string, unknown> = {}, ...children: SlotNode[]) =>
  ({ tag, props, children }) as SlotNode;

describe("the state in the address", () => {
  it("writes the version, the component, each property set and the text", () => {
    expect(
      encodeState(
        state(
          { variant: "ghost", disabled: true, rows: 2.5, label: "a&b=c #d" },
          { "": ["Hi there"] },
        ),
      ),
    ).toBe(
      "v=1&component=idg-button&prop.variant=ghost&prop.disabled=true&prop.rows=2.5&prop.label=a%26b%3Dc+%23d&slot=Hi+there",
    );
  });

  it("reads back what it wrote, exactly, an unset property and an empty text included", () => {
    const shared = state(
      { size: 2, href: "/a?b=1", label: "<b>x</b>", disabled: false, rows: -3e2 },
      { "": ["Ünïcødé ‮ <script>"] },
    );
    expect(decodeState(`#${encodeState(shared)}`, CATALOGUE, ICON)).toEqual({
      state: shared,
      dropped: 0,
    });
    const bare = state({});
    expect(decodeState(encodeState(bare), CATALOGUE, ICON)).toEqual({ state: bare, dropped: 0 });
  });

  it("starts a component named alone as its example, and an empty fragment as the fallback's", () => {
    expect(decodeState("#component=idg-button", CATALOGUE, ICON)).toEqual({
      state: startState(BUTTON),
      dropped: 0,
    });
    expect(decodeState("", CATALOGUE, ICON)).toEqual({ state: startState(ICON), dropped: 0 });
  });

  it.each([
    ["an unknown component", "v=1&component=idg-nope&prop.variant=ghost", ICON, 3],
    ["markup as the component", "component=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E", ICON, 1],
    ["the component twice", "component=idg-button&component=idg-icon", ICON, 2],
    [
      "a fragment past its bound",
      `component=idg-button&slot=${"x".repeat(SANDBOX_LIMITS.fragment)}`,
      ICON,
      1,
    ],
    ["another format", "v=2&component=idg-button&prop.variant=ghost", BUTTON, 2],
    ["no format", "component=idg-button&prop.variant=ghost", BUTTON, 1],
  ])("falls back for %s, counting what it left out", (_, fragment, expected, dropped) => {
    expect(decodeState(fragment, CATALOGUE, ICON)).toEqual({
      state: startState(expected),
      dropped,
    });
  });

  it.each([
    ["a value outside a choice", "prop.variant=loud"],
    ["a number for a choice of words", "prop.variant=1"],
    ["a word for a choice of numbers", "prop.size=two"],
    ["a word for a number", "prop.rows=lots"],
    ["a number past its bound", "prop.rows=1e12"],
    ["a number that is not finite", "prop.rows=Infinity"],
    ["a boolean that is neither", "prop.disabled=yes"],
    ["a script address", "prop.href=javascript%3Aalert(1)"],
    ["a data address", "prop.href=data%3Atext%2Fhtml%2C%3Cscript%3E"],
    ["a protocol-relative address", "prop.href=%2F%2Fevil.example"],
    ["a property without a control", "prop.client=x"],
    ["a prototype key", "prop.__proto__=x"],
    ["a constructor key", "prop.constructor=x"],
    ["a bare prototype key", "__proto__=x"],
    ["an unknown key", "onload=alert(1)"],
    ["a text past its bound", `prop.href=${"x".repeat(SANDBOX_LIMITS.text + 1)}`],
    ["a property given twice", "prop.variant=ghost&prop.variant=primary"],
  ])("leaves out %s and counts it", (_, setting) => {
    const decoded = decodeState(
      `v=1&component=idg-button&prop.label=kept&${setting}`,
      CATALOGUE,
      ICON,
    );
    expect(decoded.state).toEqual(state({ label: "kept" }));
    expect(Object.getPrototypeOf(decoded.state.props)).toBeNull();
    expect(decoded.dropped).toBe(setting.split("&").length);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it("leaves out text for a component without a default slot, or whose default slot takes none", () => {
    expect(decodeState("v=1&component=idg-icon&slot=x", CATALOGUE, BUTTON)).toEqual({
      state: state({}, {}, "idg-icon"),
      dropped: 1,
    });
    expect(decodeState("v=1&component=idg-accordion&slot=x", CATALOGUE, BUTTON)).toEqual({
      state: state({}, {}, "idg-accordion"),
      dropped: 1,
    });
  });

  it("reads numbers written as a person would", () => {
    expect(
      decodeState("v=1&component=idg-button&prop.rows=.5&prop.size=1", CATALOGUE, ICON).state,
    ).toEqual(state({ rows: 0.5, size: 1 }));
  });
});

describe("a state as untrusted data", () => {
  it("is kept when every part is one the catalogue allows", () => {
    expect(
      checkState(
        { tag: "idg-button", props: { variant: "primary", rows: 1 }, slots: { "": ["x"] } },
        CATALOGUE,
      ),
    ).toEqual(state({ variant: "primary", rows: 1 }, { "": ["x"] }));
  });

  it.each([
    ["not an object", "idg-button"],
    ["null", null],
    ["a list", []],
    ["an unknown component", { tag: "idg-nope", props: {}, slots: {} }],
    ["a tag that is not text", { tag: ["idg-button"], props: {}, slots: {} }],
    ["props that are a list", { tag: "idg-button", props: [], slots: {} }],
    ["props that are null", { tag: "idg-button", props: null, slots: {} }],
    ["an unknown property", { tag: "idg-button", props: { innerHTML: "<b>" }, slots: {} }],
    [
      "a prototype key",
      { tag: "idg-button", props: JSON.parse('{"__proto__":{"x":1}}') as unknown, slots: {} },
    ],
    ["a value of the wrong type", { tag: "idg-button", props: { rows: "3" }, slots: {} }],
    ["an object value", { tag: "idg-button", props: { label: { toString: "x" } }, slots: {} }],
    ["the first format's text in place of slots", { tag: "idg-button", props: {}, slot: "x" }],
    ["slots that are text", { tag: "idg-button", props: {}, slots: "<b>x</b>" }],
    [
      "a slot past its bound",
      {
        tag: "idg-button",
        props: {},
        slots: { "": ["x".repeat(CONTENT_LIMITS.text + 1)] },
      },
    ],
    [
      "markup as an element of a slot",
      { tag: "idg-button", props: {}, slots: { "": [{ tag: "img", props: {}, children: [] }] } },
    ],
    [
      "a property's text holding half a character, as a message to the frame can",
      { tag: "idg-button", props: { label: "Sa\uD800ve" }, slots: {} },
    ],
    [
      "a block's property holding half a character",
      {
        tag: "idg-button",
        props: {},
        slots: { start: [{ tag: "idg-icon", props: { label: "\uDC00" }, children: [] }] },
      },
    ],
    [
      "text for a component without a default slot",
      { tag: "idg-icon", props: {}, slots: { "": ["x"] } },
    ],
    [
      "more properties than any component has",
      {
        tag: "idg-button",
        props: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`p${String(i)}`, 1])),
        slots: {},
      },
    ],
  ])("is refused when %s", (_, input) => {
    expect(checkState(input, CATALOGUE)).toBeUndefined();
  });
});

describe("what changed from one state to the next", () => {
  const body = (...nodes: SlotNode[]): SlotContent => ({ "": nodes });
  const cover: SandboxState = {
    tag: "idg-cover",
    props: { minHeight: "screen" },
    slots: body("One", element("strong", {}, "Two")),
  };

  it("is the slots' text alone when the component, every property and each slot's tree are the same", () => {
    expect(
      onlyTextChanged(cover, { ...cover, slots: body("One more", element("strong", {}, "Two")) }),
    ).toBe(true);
    expect(
      onlyTextChanged(cover, {
        ...cover,
        props: { minHeight: "screen" },
        slots: body("", element("strong", {}, "")),
      }),
    ).toBe(true);
  });

  it("is more when nothing came before, nothing changed, or the component, a property, the properties set or a slot's tree differ", () => {
    expect(onlyTextChanged(undefined, cover)).toBe(false);
    expect(onlyTextChanged(cover, cover)).toBe(false);
    expect(
      onlyTextChanged(cover, { ...cover, slots: body("One", element("strong", {}, "Two")) }),
    ).toBe(false);
    expect(onlyTextChanged(cover, { ...cover, tag: "idg-card", slots: body("Two") })).toBe(false);
    const twice = body("Two", element("strong", {}, "Three"));
    expect(onlyTextChanged(cover, { ...cover, props: { minHeight: "2xl" }, slots: twice })).toBe(
      false,
    );
    expect(onlyTextChanged(cover, { ...cover, props: {}, slots: twice })).toBe(false);
    expect(
      onlyTextChanged(cover, { ...cover, props: { minHeight: "screen", gap: "s" }, slots: twice }),
    ).toBe(false);
    // A block added, removed, moved or made another element, or another slot given content.
    for (const slots of [
      body("One", element("strong", {}, "Two"), "Three"),
      body("One"),
      body(element("strong", {}, "Two"), "One"),
      body("One", element("em", {}, "Two")),
      { ...cover.slots, top: ["Top"] },
      { "": [cover.slots[""]?.[0] ?? "", element("strong", {}, "Three")], top: ["Top"] },
      {},
    ]) {
      expect(onlyTextChanged(cover, { ...cover, slots }), JSON.stringify(slots)).toBe(false);
    }
  });
});

describe("an edit from a control", () => {
  // The state an edit makes, or undefined for one not made, whatever the reason.
  const afterEdit = (current: SandboxState | undefined, edit: StateEdit, catalogue: Catalogue) => {
    const outcome = tryEdit(current, edit, catalogue, 0);
    return "state" in outcome ? outcome.state : undefined;
  };
  const open = startState(BUTTON);
  const content = (tag: string, slot: string, edit: BlockEdit) =>
    ({ tag, kind: "content", drawnIn: 0, slot, edit }) as const;

  it("sets or unsets a property, or changes the slots' content, of the component open", () => {
    expect(
      afterEdit(
        open,
        { tag: "idg-button", kind: "prop", drawnIn: 0, name: "href", value: "/a/" },
        CATALOGUE,
      ),
    ).toEqual(state({ variant: "ghost", href: "/a/" }, { "": ["Save"] }));
    expect(
      afterEdit(
        open,
        { tag: "idg-button", kind: "prop", drawnIn: 0, name: "variant", value: undefined },
        CATALOGUE,
      ),
    ).toEqual(state({}, { "": ["Save"] }));
    expect(
      afterEdit(open, content("idg-button", "", { op: "text", index: 0, text: "Go" }), CATALOGUE),
    ).toEqual(state({ variant: "ghost" }, { "": ["Go"] }));
    expect(
      afterEdit(
        open,
        content("idg-button", "start", { op: "add", node: element("idg-icon") }),
        CATALOGUE,
      ),
    ).toEqual(state({ variant: "ghost" }, { "": ["Save"], start: [element("idg-icon")] }));
  });

  it("keeps the slots in the catalogue's order whatever order they were given content in, and leaves an emptied one out", () => {
    let card: SandboxState | undefined = state({}, {}, "idg-card");
    for (const slot of ["header", "footer", ""]) {
      card = afterEdit(
        card,
        content("idg-card", slot, {
          op: "add",
          node: slot === "footer" ? element("idg-button", {}, "Go") : "x",
        }),
        CATALOGUE,
      );
    }
    expect(Object.keys(card?.slots ?? {})).toEqual(["", "footer", "header"]);
    card = afterEdit(card, content("idg-card", "footer", { op: "remove", index: 0 }), CATALOGUE);
    expect(Object.keys(card?.slots ?? {})).toEqual(["", "header"]);
  });

  it("is dropped when it is from a control of a component no longer open, or before one is", () => {
    const icon = startState(ICON);
    const text = content("idg-button", "", { op: "text", index: 0, text: "Stale" });
    expect(afterEdit(icon, text, CATALOGUE)).toBe(undefined);
    expect(
      afterEdit(
        icon,
        { tag: "idg-button", kind: "prop", drawnIn: 0, name: "href", value: "/a/" },
        CATALOGUE,
      ),
    ).toBe(undefined);
    expect(afterEdit(undefined, text, CATALOGUE)).toBe(undefined);
  });

  it("is dropped when the block it edits is no longer there, or it would take the content past its bounds", () => {
    expect(
      afterEdit(open, content("idg-button", "", { op: "text", index: 3, text: "x" }), CATALOGUE),
    ).toBe(undefined);
    expect(
      afterEdit(open, content("idg-button", "", { op: "move", index: 0, by: -1 }), CATALOGUE),
    ).toBe(undefined);
    expect(
      afterEdit(
        open,
        content("idg-button", "", {
          op: "text",
          index: 0,
          text: "x".repeat(CONTENT_LIMITS.text + 1),
        }),
        CATALOGUE,
      ),
    ).toBe(undefined);
    const full = state({}, { "": Array.from({ length: CONTENT_LIMITS.nodes }, () => "a") });
    expect(afterEdit(full, content("idg-button", "", { op: "add", node: "b" }), CATALOGUE)).toBe(
      undefined,
    );
  });

  it("leaves out a slot whose one block of text is emptied, and keeps every other block", () => {
    expect(
      afterEdit(open, content("idg-button", "", { op: "text", index: 0, text: "" }), CATALOGUE),
    ).toEqual(state({ variant: "ghost" }));
    // An empty block beside the one typed away stays, as the editor shows it: none is removed
    // that the visitor did not remove.
    const pair = state({}, { "": ["hello", ""] }, "idg-card");
    expect(
      afterEdit(pair, content("idg-card", "", { op: "text", index: 0, text: "" }), CATALOGUE),
    ).toEqual(state({}, { "": ["", ""] }, "idg-card"));
    const both = state({}, { "": ["Save", element("strong", {}, "now")] });
    expect(
      afterEdit(both, content("idg-button", "", { op: "text", index: 0, text: "" }), CATALOGUE),
    ).toEqual(state({}, { "": ["", element("strong", {}, "now")] }));
  });

  it("says why it is not made: its block is gone, or which bound the state it makes would pass", () => {
    const at = (current: SandboxState, edit: StateEdit) => tryEdit(current, edit, CATALOGUE, 0);
    const text = (index: number, value: string) =>
      content("idg-button", "", { op: "text", index, text: value });
    expect(at(open, text(3, "x"))).toEqual({ refused: "gone" });
    expect(at(startState(ICON), text(0, "x"))).toEqual({ refused: "gone" });
    expect(at(open, text(0, "x".repeat(1_000)))).toHaveProperty("state");
    expect(at(open, text(0, "x".repeat(1_001)))).toEqual({ refused: "text" });
    const two = state({}, { "": ["x".repeat(1_000), "x".repeat(999)] });
    expect(at(two, text(1, "x".repeat(1_000)))).toHaveProperty("state");
    const full = state({}, { "": ["x".repeat(1_000), "x".repeat(1_000)] });
    expect(at(full, content("idg-button", "", { op: "add", node: "x" }))).toEqual({
      refused: "characters",
    });
    const many = state({}, { "": Array.from({ length: 64 }, () => "a") });
    expect(at(many, content("idg-button", "", { op: "add", node: "" }))).toEqual({
      refused: "nodes",
    });
    // Text other than plain letters takes more of the address: a euro sign is nine characters.
    const euros = (count: number) => text(0, "€".repeat(count));
    const base = encodeState(state({ variant: "ghost" }, { "": [""] })).length;
    const most = Math.floor((SANDBOX_LIMITS.fragment - base) / 9);
    const made = at(open, euros(most));
    expect(made).toHaveProperty("state");
    if ("state" in made) expect(encodeState(made.state).length).toBeLessThanOrEqual(8_000);
    expect(at(open, euros(most + 1))).toEqual({ refused: "address" });
    expect(SANDBOX_LIMITS.fragment).toBe(8_000);
  });

  it("is dropped as gone when its control was drawn before the state now open was opened, whatever it edits", () => {
    // Each opening (an address, Start again, Try, another component) is a new generation: a control
    // drawn for an earlier one is stale, and its edit reaches nothing of the state opened since.
    const card = state({ heading: "Plans" }, { "": ["a", element("strong", {}, "b")] }, "idg-card");
    const edits: StateEdit[] = [
      { tag: "idg-card", kind: "prop", drawnIn: 1, name: "heading", value: "Other" },
      {
        tag: "idg-card",
        kind: "content",
        drawnIn: 1,
        slot: "",
        edit: { op: "text", index: 0, text: "x" },
      },
      {
        tag: "idg-card",
        kind: "content",
        drawnIn: 1,
        slot: "",
        edit: { op: "move", index: 0, by: 1 },
      },
      { tag: "idg-card", kind: "content", drawnIn: 1, slot: "", edit: { op: "remove", index: 1 } },
      { tag: "idg-card", kind: "content", drawnIn: 1, slot: "", edit: { op: "add", node: "c" } },
    ];
    for (const edit of edits) {
      expect(tryEdit(card, edit, CATALOGUE, 2), edit.kind).toEqual({ refused: "gone" });
      expect(tryEdit(card, edit, CATALOGUE, 1), edit.kind).toHaveProperty("state");
    }
  });

  it("refuses a block's property that holds half a character, as its own text would be", () => {
    const link = state({}, { footer: [element("idg-link", { href: "/a/" }, "go")] }, "idg-card");
    expect(
      tryEdit(
        link,
        content("idg-card", "footer", { op: "prop", index: 0, name: "href", value: "/a/\uD800" }),
        CATALOGUE,
        0,
      ),
    ).toEqual({ refused: "unpaired" });
  });

  it("refuses text that holds half a character (a lone surrogate), which an address cannot keep", () => {
    for (const text of ["a\uD800b", "\uDC00", "x\uD83D"]) {
      expect(
        tryEdit(open, content("idg-button", "", { op: "text", index: 0, text }), CATALOGUE, 0),
      ).toEqual({ refused: "unpaired" });
      expect(
        tryEdit(open, content("idg-button", "", { op: "add", node: text }), CATALOGUE, 0),
      ).toEqual({ refused: "unpaired" });
      expect(
        tryEdit(
          open,
          { tag: "idg-button", kind: "prop", drawnIn: 0, name: "href", value: `/${text}` },
          CATALOGUE,
          0,
        ),
      ).toEqual({ refused: "unpaired" });
    }
    // A whole character written as two halves is one character, and is kept.
    expect(
      afterEdit(open, content("idg-button", "", { op: "text", index: 0, text: "😀" }), CATALOGUE),
    ).toEqual(state({ variant: "ghost" }, { "": ["😀"] }));
  });

  it("is made at exactly the address's length, and refused one character past it", () => {
    // Plain letters take one character of the address each, so the text can meet the bound exactly.
    const text = (length: number) => "€".repeat(875) + "a".repeat(length);
    const length = (letters: number) =>
      encodeState(state({ variant: "ghost" }, { "": [text(letters)] })).length;
    const letters = SANDBOX_LIMITS.fragment - length(0);
    expect(length(letters)).toBe(8_000);
    const edit = (count: number) =>
      content("idg-button", "", { op: "text", index: 0, text: text(count) });
    const made = tryEdit(open, edit(letters), CATALOGUE, 0);
    expect("state" in made && encodeState(made.state).length).toBe(8_000);
    expect(tryEdit(open, edit(letters + 1), CATALOGUE, 0)).toEqual({ refused: "address" });
  });

  it("never makes a state the catalogue refuses otherwise: such an edit is a mistake in the page, and throws", () => {
    const icon = startState(ICON);
    expect(() =>
      afterEdit(icon, content("idg-icon", "", { op: "add", node: "Text" }), CATALOGUE),
    ).toThrow("An edit of idg-icon made a state the catalogue refuses");
    expect(() =>
      afterEdit(
        open,
        content("idg-button", "", { op: "add", node: element("script", {}, "alert(1)") }),
        CATALOGUE,
      ),
    ).toThrow("An edit of idg-button made a state the catalogue refuses");
    expect(() =>
      afterEdit(
        open,
        content("idg-button", "start", { op: "add", node: element("idg-icon", { onclick: "x" }) }),
        CATALOGUE,
      ),
    ).toThrow("An edit of idg-button made a state the catalogue refuses");
    expect(() =>
      afterEdit(
        open,
        { tag: "idg-button", kind: "prop", drawnIn: 0, name: "rows", value: "many" },
        CATALOGUE,
      ),
    ).toThrow("An edit of idg-button made a state the catalogue refuses");
    expect(() =>
      afterEdit(
        open,
        { tag: "idg-button", kind: "prop", drawnIn: 0, name: "client", value: "x" },
        CATALOGUE,
      ),
    ).toThrow("An edit of idg-button made a state the catalogue refuses");
  });
});

describe("slots' content in the address", () => {
  const card = state(
    { heading: "Plans" },
    {
      "": ["Pick ", element("strong", {}, "one"), element("ul", {}, element("li", {}, "A"))],
      footer: [element("idg-button", { variant: "ghost" }, "Buy")],
      header: ["New"],
    },
    "idg-card",
  );

  it("leaves out text that holds half a character (a lone surrogate), which no address could write back", () => {
    for (const json of ['["\\ud800"]', '["a\\udc00"]', '[["strong","\\ud83d"]]']) {
      expect(
        decodeState(
          `#v=1&component=idg-button&content=${encodeURIComponent(json)}`,
          CATALOGUE,
          ICON,
        ),
        json,
      ).toEqual({ state: state({}), dropped: 1 });
    }
    expect(
      decodeState(
        `#v=1&component=idg-button&content=${encodeURIComponent('["\\ud83d\\ude00"]')}`,
        CATALOGUE,
        ICON,
      ),
    ).toEqual({ state: state({}, { "": ["😀"] }), dropped: 0 });
  });

  it("writes the default slot's text alone as it always has, and any other content as its compact tree", () => {
    expect(encodeState(state({}, { "": ["Save"] }))).toBe("v=1&component=idg-button&slot=Save");
    expect(encodeState(card)).toBe(
      `v=1&component=idg-card&prop.heading=Plans&${new URLSearchParams([
        ["content", '["Pick ",["strong","one"],["ul",["li","A"]]]'],
        ["content.footer", '[["idg-button",{"variant":"ghost"},"Buy"]]'],
        ["content.header", '["New"]'],
      ]).toString()}`,
    );
  });

  it("reads back what it wrote, exactly", () => {
    expect(decodeState(encodeState(card), CATALOGUE, ICON)).toEqual({ state: card, dropped: 0 });
  });

  it("reads a link of the first format, whose slot= is the default slot's text", () => {
    expect(
      decodeState("v=1&component=idg-button&slot=%3Cb%3EHi%3C%2Fb%3E", CATALOGUE, ICON),
    ).toEqual({
      state: state({}, { "": ["<b>Hi</b>"] }),
      dropped: 0,
    });
    expect(decodeState("v=1&component=idg-button&slot=", CATALOGUE, ICON)).toEqual({
      state: state({}, { "": [""] }),
      dropped: 0,
    });
  });

  it.each([
    ["text that is not the compact form", "content.header=%3Cb%3Ex"],
    ["an unknown tag", `content.header=${encodeURIComponent('[["script","alert(1)"]]')}`],
    [
      "markup's attributes",
      `content.header=${encodeURIComponent('[["span",{"onclick":"x"},"x"]]')}`,
    ],
    [
      "a slot attribute",
      `content.header=${encodeURIComponent('[["span",{"slot":"footer"},"x"]]')}`,
    ],
    ["a style attribute", `content.header=${encodeURIComponent('[["span",{"style":"x"},"x"]]')}`],
    [
      "a script address",
      `content.header=${encodeURIComponent('[["idg-link",{"href":"javascript:alert(1)"},"x"]]')}`,
    ],
    ["an unknown slot", `content.aside=${encodeURIComponent('["x"]')}`],
    ["a slot without an editor", `content.media=${encodeURIComponent('["x"]')}`],
    ["an empty slot", `content.header=${encodeURIComponent("[]")}`],
    [
      "a slot given twice",
      `content.header=${encodeURIComponent('["x"]')}&content.header=%5B%22y%22%5D`,
    ],
    ["the default slot's text and its tree both", `slot=x&content=${encodeURIComponent('["y"]')}`],
    [
      "nesting past the bound",
      `content.header=${encodeURIComponent(`[${'["strong",'.repeat(6)}"x"${"]".repeat(6)}]`)}`,
    ],
    ["a text past its bound", `slot=${"x".repeat(CONTENT_LIMITS.text + 1)}`],
    [
      "a prototype key",
      `content.header=${encodeURIComponent('[["idg-badge",{"__proto__":{"x":1}}]]')}`,
    ],
  ])("leaves out %s and counts it", (_, setting) => {
    const decoded = decodeState(
      `v=1&component=idg-card&content.footer=${encodeURIComponent('[["idg-link","Kept"]]')}&${setting}`,
      CATALOGUE,
      ICON,
    );
    const kept = { footer: [element("idg-link", {}, "Kept")] };
    // What is left out of the default slot when both are given is the second of the two.
    const first = setting.startsWith("slot=x&") ? { "": ["x"], ...kept } : kept;
    expect(decoded.state).toEqual(state({}, first, "idg-card"));
    expect(decoded.dropped).toBe(setting.startsWith("slot=x&") ? 1 : setting.split("&").length);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it("leaves out a slot's content that would take the slots past their bounds, and keeps those before it", () => {
    const words = (count: number) =>
      encodeURIComponent(JSON.stringify(Array.from({ length: count }, () => "a")));
    const half = CONTENT_LIMITS.nodes / 2;
    const decoded = decodeState(
      `v=1&component=idg-card&content=${words(half)}&content.header=${words(half + 1)}`,
      CATALOGUE,
      ICON,
    );
    expect(Object.keys(decoded.state.slots)).toEqual([""]);
    expect(decoded.dropped).toBe(1);
  });
});

/**
 * A generator of numbers from a seed, so the round trip below meets the same states on every run,
 * and a failure can be found again.
 */
function seeded(seed: number): () => number {
  let current = seed;
  return () => {
    current = (current * 1_103_515_245 + 12_345) % 2_147_483_648;
    return current / 2_147_483_648;
  };
}

describe("a state's round trip through the address", () => {
  const characters = [
    "a",
    "Z",
    " ",
    "&",
    "=",
    "+",
    "#",
    "%",
    "<",
    '"',
    "\\",
    "\n",
    "é",
    "😀",
    "‮",
    "[",
  ];
  const pick = <T>(random: () => number, list: readonly T[]): T =>
    list[Math.floor(random() * list.length)] as T;
  const randomText = (random: () => number) =>
    Array.from({ length: Math.floor(random() * 6) }, () => pick(random, characters)).join("");

  /** Random nodes a place takes, within a share of the bounds. */
  const randomNodes = (random: () => number, takes: readonly string[], depth: number): SlotNode[] =>
    Array.from({ length: Math.floor(random() * (depth === 0 ? 4 : 3)) }, (): SlotNode => {
      const tag = pick(random, takes);
      if (tag === TEXT) return randomText(random);
      const props: Record<string, unknown> = {};
      for (const prop of propsOfElement(tag, CATALOGUE)) {
        if (random() < 0.5) continue;
        const { control } = prop;
        props[prop.name] =
          control.kind === "choice"
            ? pick(random, control.options)
            : control.kind === "boolean"
              ? control.default === undefined || random() < 0.5
              : control.kind === "number"
                ? Math.round((random() - 0.5) * 1e6) / 100
                : control.url === "link"
                  ? pick(random, ["/a/?b=1&c", "https://example.com/#x", "", "?q= +"])
                  : randomText(random);
      }
      const children = ELEMENTS[tag] ?? [];
      return {
        tag,
        props: props as Record<string, string>,
        children:
          depth >= 2 || children.length === 0 ? [] : randomNodes(random, children, depth + 1),
      };
    });

  it("gives back every state it wrote, exactly, with nothing left out", () => {
    const random = seeded(98);
    for (let run = 0; run < 2_000; run += 1) {
      const entry = pick(random, CATALOGUE.components);
      const slots: Record<string, SlotNode[]> = {};
      for (const slot of entry.slots) {
        if (slot.content === undefined || random() < 0.4) continue;
        const nodes = randomNodes(random, SLOT_CONTENT[slot.content], 0);
        if (nodes.length > 0) slots[slot.name] = nodes;
      }
      const props: Record<string, PropValue> = {};
      for (const prop of entry.props) {
        if (random() < 0.5 && prop.control.kind === "choice")
          props[prop.name] = pick(random, prop.control.options);
      }
      const checked = checkState({ tag: entry.tag, props, slots }, CATALOGUE);
      if (checked === undefined)
        throw new Error(`run ${String(run)} made a state the catalogue refuses`);
      expect(
        decodeState(`#${encodeState(checked)}`, CATALOGUE, ICON),
        `run ${String(run)}`,
      ).toEqual({
        state: checked,
        dropped: 0,
      });
    }
  });

  it("drops every edit from a control drawn before an opening, properties and nested blocks too, and makes those drawn since", () => {
    // A walk of edits and openings: each opening is a new generation, and a control may be one drawn
    // for any state before. Its edit changes the state only when it was drawn since the last opening.
    const random = seeded(103);
    const randomState = (entry: CatalogueEntry): SandboxState => {
      const slots: Record<string, SlotNode[]> = {};
      for (const slot of entry.slots) {
        if (slot.content === undefined || random() < 0.3) continue;
        const nodes = randomNodes(random, SLOT_CONTENT[slot.content], 0);
        if (nodes.length > 0) slots[slot.name] = nodes;
      }
      const props: Record<string, PropValue> = {};
      for (const prop of entry.props) {
        if (random() < 0.5 && prop.control.kind === "choice")
          props[prop.name] = pick(random, prop.control.options);
      }
      return checkState({ tag: entry.tag, props, slots }, CATALOGUE) ?? startState(entry);
    };
    /** An edit a control drawn for a state would make: of a property set, or of a block there. */
    const editFor = (drawn: SandboxState, drawnIn: number): StateEdit | undefined => {
      const entry = CATALOGUE.components.find((candidate) => candidate.tag === drawn.tag);
      const slot = entry && pick(random, entry.slots);
      const props = Object.entries(drawn.props);
      if (random() < 0.25 && props.length > 0) {
        const [name, value] = pick(random, props);
        return {
          tag: drawn.tag,
          kind: "prop",
          drawnIn,
          name,
          value: random() < 0.5 ? value : undefined,
        };
      }
      if (slot?.content === undefined) return undefined;
      const nodes = drawn.slots[slot.name] ?? [];
      const index = Math.floor(random() * nodes.length);
      const node = nodes[index];
      const blockEdits: BlockEdit[] = [
        { op: "add", node: newBlock(pick(random, SLOT_CONTENT[slot.content])) },
      ];
      if (node !== undefined) {
        const view = blockOf(node);
        if (view.kind !== "nested" && view.text !== undefined)
          blockEdits.push({ op: "text", index, text: randomText(random) });
        if (typeof node !== "string")
          for (const [name, value] of Object.entries(node.props))
            blockEdits.push({ op: "prop", index, name, value: random() < 0.5 ? value : undefined });
        blockEdits.push({ op: "remove", index }, { op: "move", index, by: 1 });
      }
      return {
        tag: drawn.tag,
        kind: "content",
        drawnIn,
        slot: slot.name,
        edit: pick(random, blockEdits),
      };
    };
    const counts = { stale: 0, made: 0, props: 0, nested: 0 };
    for (let walk = 0; walk < 60; walk += 1) {
      let generation = 0;
      let current = randomState(pick(random, CATALOGUE.components));
      const drawnFor: { readonly state: SandboxState; readonly generation: number }[] = [
        { state: current, generation },
      ];
      for (let step = 0; step < 60; step += 1) {
        if (random() < 0.15) {
          // An opening: an address, Start again, Try or another component.
          const entry =
            random() < 0.7
              ? (CATALOGUE.components.find((candidate) => candidate.tag === current.tag) ?? BUTTON)
              : pick(random, CATALOGUE.components);
          current = randomState(entry);
          generation += 1;
          drawnFor.push({ state: current, generation });
          continue;
        }
        const control = random() < 0.5 ? { state: current, generation } : pick(random, drawnFor);
        // A control drawn since the last opening is drawn for the state as it is now: the page's
        // keys follow each block through the visitor's own edits.
        const drawn = control.generation === generation ? current : control.state;
        const edit = editFor(drawn, control.generation);
        if (edit === undefined) continue;
        const outcome = tryEdit(current, edit, CATALOGUE, generation);
        if (control.generation !== generation) {
          expect(outcome).toEqual({ refused: "gone" });
          counts.stale += 1;
          if (edit.kind === "prop" || (edit.kind === "content" && edit.edit.op === "prop"))
            counts.props += 1;
          if (
            edit.kind === "content" &&
            edit.edit.op !== "add" &&
            blockOf(drawn.slots[edit.slot]?.[edit.edit.index] ?? "").kind === "nested"
          )
            counts.nested += 1;
          continue;
        }
        if (!("state" in outcome)) continue;
        counts.made += 1;
        current = outcome.state;
        drawnFor.push({ state: current, generation });
      }
    }
    expect(counts.stale).toBeGreaterThan(300);
    expect(counts.made).toBeGreaterThan(300);
    expect(counts.props).toBeGreaterThan(50);
    expect(counts.nested).toBeGreaterThan(10);
  });
});

describe("a state the editor makes, at its bounds, through the address", () => {
  /** Text that the address writes long: other alphabets, emoji, and what JSON and a query escape. */
  const characters = ["a", "ж", "語", "€", "😀", '"', "\\", "&", "=", "%", "+", " ", "\n", "é"];

  it("is never more than the address keeps, and comes back exactly, whatever text it holds", () => {
    const random = seeded(101);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
    const write = () => {
      const length = random() < 0.3 ? 900 + Math.floor(random() * 200) : Math.floor(random() * 40);
      return Array.from({ length }, () => pick(characters)).join("");
    };
    let made = 0;
    const reasons = new Set<string>();
    for (let walk = 0; walk < 60; walk += 1) {
      const entry = pick(
        CATALOGUE.components.filter((candidate) => candidate.slots.some((slot) => slot.content)),
      );
      let current = startState(entry);
      for (let step = 0; step < 40; step += 1) {
        const slot = pick(entry.slots);
        if (slot.content === undefined) continue;
        const nodes = current.slots[slot.name] ?? [];
        const index = Math.floor(random() * (nodes.length + 1));
        const takes = SLOT_CONTENT[slot.content];
        const tag = pick(takes);
        const node = nodes[index];
        const view = node === undefined ? undefined : blockOf(node);
        // A text edit only of a block that shows its text, as the editor makes them.
        const shows =
          view?.kind === "text" ||
          view?.kind === "list" ||
          (view?.kind === "element" && view.text !== undefined);
        const edits: BlockEdit[] = [
          { op: "add", node: tag === TEXT ? write() : newBlock(tag) },
          ...(shows ? [{ op: "text", index, text: write() } as const] : []),
          { op: "remove", index },
          { op: "move", index, by: 1 },
        ];
        const textProps = entry.props.filter(
          (prop) => prop.control.kind === "text" && prop.control.url === undefined,
        );
        const edit: StateEdit =
          textProps.length > 0 && random() < 0.2
            ? {
                tag: entry.tag,
                kind: "prop",
                drawnIn: 0,
                name: pick(textProps).name,
                value: Array.from({ length: Math.floor(random() * 60) }, () =>
                  pick(characters),
                ).join(""),
              }
            : { tag: entry.tag, kind: "content", drawnIn: 0, slot: slot.name, edit: pick(edits) };
        const outcome = tryEdit(current, edit, CATALOGUE, 0);
        if (!("state" in outcome)) {
          reasons.add(outcome.refused);
          continue;
        }
        made += 1;
        current = outcome.state;
        const fragment = encodeState(current);
        expect(fragment.length).toBeLessThanOrEqual(SANDBOX_LIMITS.fragment);
        expect(decodeState(`#${fragment}`, CATALOGUE, ICON)).toEqual({
          state: current,
          dropped: 0,
        });
      }
    }
    // The walks reach the bounds as well as stay within them.
    expect(made).toBeGreaterThan(300);
    expect([...reasons]).toEqual(expect.arrayContaining(["address", "nodes", "text"]));
  });
});
