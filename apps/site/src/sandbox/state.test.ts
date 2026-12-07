import { describe, expect, it } from "vitest";
import { SANDBOX_LIMITS, type Catalogue, type CatalogueEntry } from "./catalogue.ts";
import {
  checkState,
  decodeState,
  editState,
  encodeState,
  onlyTextChanged,
  startState,
  type SandboxState,
} from "./state.ts";

const BUTTON: CatalogueEntry = {
  tag: "idg-button",
  summary: "A button.",
  group: "Controls",
  props: [
    {
      name: "variant",
      attribute: "variant",
      description: "",
      control: {
        kind: "choice",
        options: ["primary", "ghost"],
        optional: false,
        default: "primary",
      },
    },
    {
      name: "size",
      attribute: "size",
      description: "",
      control: { kind: "choice", options: [1, 2], optional: true },
    },
    { name: "href", attribute: "href", description: "", control: { kind: "text", url: "link" } },
    { name: "label", attribute: "label", description: "", control: { kind: "text" } },
    { name: "rows", attribute: "rows", description: "", control: { kind: "number" } },
    {
      name: "disabled",
      attribute: "disabled",
      description: "",
      control: { kind: "boolean", default: false },
    },
  ],
  uncontrolled: [{ name: "client", reason: "A script sets it." }],
  events: [],
  defaultSlot: true,
  namedSlots: [],
  start: { props: { variant: "ghost" }, slot: "Save" },
};

const ICON: CatalogueEntry = {
  ...BUTTON,
  tag: "idg-icon",
  defaultSlot: false,
  start: { props: {}, slot: "" },
};

const CATALOGUE: Catalogue = { components: [BUTTON, ICON] };

const state = (props: SandboxState["props"], slot = "", tag = "idg-button"): SandboxState => ({
  tag,
  props: Object.assign(Object.create(null) as object, props),
  slot,
});

describe("the state in the address", () => {
  it("writes the version, the component, each property set and the text", () => {
    expect(
      encodeState(
        state({ variant: "ghost", disabled: true, rows: 2.5, label: "a&b=c #d" }, "Hi there"),
      ),
    ).toBe(
      "v=1&component=idg-button&prop.variant=ghost&prop.disabled=true&prop.rows=2.5&prop.label=a%26b%3Dc+%23d&slot=Hi+there",
    );
  });

  it("reads back what it wrote, exactly, an unset property and an empty text included", () => {
    const shared = state(
      { size: 2, href: "/a?b=1", label: "<b>x</b>", disabled: false, rows: -3e2 },
      "Ünïcødé ‮ <script>",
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

  it("leaves out text for a component without a default slot", () => {
    expect(decodeState("v=1&component=idg-icon&slot=x", CATALOGUE, BUTTON)).toEqual({
      state: state({}, "", "idg-icon"),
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
        { tag: "idg-button", props: { variant: "primary", rows: 1 }, slot: "x" },
        CATALOGUE,
      ),
    ).toEqual(state({ variant: "primary", rows: 1 }, "x"));
  });

  it.each([
    ["not an object", "idg-button"],
    ["null", null],
    ["a list", []],
    ["an unknown component", { tag: "idg-nope", props: {}, slot: "" }],
    ["a tag that is not text", { tag: ["idg-button"], props: {}, slot: "" }],
    ["props that are a list", { tag: "idg-button", props: [], slot: "" }],
    ["props that are null", { tag: "idg-button", props: null, slot: "" }],
    ["an unknown property", { tag: "idg-button", props: { innerHTML: "<b>" }, slot: "" }],
    [
      "a prototype key",
      { tag: "idg-button", props: JSON.parse('{"__proto__":{"x":1}}') as unknown, slot: "" },
    ],
    ["a value of the wrong type", { tag: "idg-button", props: { rows: "3" }, slot: "" }],
    ["an object value", { tag: "idg-button", props: { label: { toString: "x" } }, slot: "" }],
    ["a slot that is not text", { tag: "idg-button", props: {}, slot: 3 }],
    [
      "a slot past its bound",
      { tag: "idg-button", props: {}, slot: "x".repeat(SANDBOX_LIMITS.slot + 1) },
    ],
    ["text for a component without a default slot", { tag: "idg-icon", props: {}, slot: "x" }],
    [
      "more properties than any component has",
      {
        tag: "idg-button",
        props: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`p${String(i)}`, 1])),
        slot: "",
      },
    ],
  ])("is refused when %s", (_, input) => {
    expect(checkState(input, CATALOGUE)).toBeUndefined();
  });
});

describe("what changed from one state to the next", () => {
  const cover: SandboxState = { tag: "idg-cover", props: { minHeight: "screen" }, slot: "One" };

  it("is the slot's text alone when the component and every property are the same", () => {
    expect(onlyTextChanged(cover, { ...cover, slot: "One more" })).toBe(true);
    expect(onlyTextChanged(cover, { ...cover, props: { minHeight: "screen" }, slot: "" })).toBe(
      true,
    );
  });

  it("is more when nothing came before, nothing changed, or the component, a property or the properties set differ", () => {
    expect(onlyTextChanged(undefined, cover)).toBe(false);
    expect(onlyTextChanged(cover, cover)).toBe(false);
    expect(onlyTextChanged(cover, { ...cover, tag: "idg-card", slot: "Two" })).toBe(false);
    expect(onlyTextChanged(cover, { ...cover, props: { minHeight: "2xl" }, slot: "Two" })).toBe(
      false,
    );
    expect(onlyTextChanged(cover, { ...cover, props: {}, slot: "Two" })).toBe(false);
    const two: SandboxState = {
      tag: "idg-cover",
      props: { minHeight: "screen", gap: "s" },
      slot: "A",
    };
    expect(
      onlyTextChanged(two, { ...two, props: { minHeight: "screen", gap: "m" }, slot: "B" }),
    ).toBe(false);
    expect(
      onlyTextChanged(cover, { ...cover, props: { minHeight: "screen", gap: "s" }, slot: "Two" }),
    ).toBe(false);
  });
});

describe("an edit from a control", () => {
  const open = startState(BUTTON);

  it("sets or unsets a property, or the slot's text, of the component open", () => {
    expect(
      editState(open, { tag: "idg-button", kind: "prop", name: "href", value: "/a/" }, CATALOGUE),
    ).toEqual(state({ variant: "ghost", href: "/a/" }, "Save"));
    expect(
      editState(
        open,
        { tag: "idg-button", kind: "prop", name: "variant", value: undefined },
        CATALOGUE,
      ),
    ).toEqual(state({}, "Save"));
    expect(editState(open, { tag: "idg-button", kind: "slot", text: "Go" }, CATALOGUE)).toEqual(
      state({ variant: "ghost" }, "Go"),
    );
    expect(
      editState(
        open,
        { tag: "idg-button", kind: "slot", text: "x".repeat(SANDBOX_LIMITS.slot + 5) },
        CATALOGUE,
      )?.slot,
    ).toBe("x".repeat(SANDBOX_LIMITS.slot));
  });

  it("is dropped when it is from a control of a component no longer open, or before one is", () => {
    const icon = startState(ICON);
    expect(editState(icon, { tag: "idg-button", kind: "slot", text: "Stale" }, CATALOGUE)).toBe(
      undefined,
    );
    expect(
      editState(icon, { tag: "idg-button", kind: "prop", name: "href", value: "/a/" }, CATALOGUE),
    ).toBe(undefined);
    expect(editState(undefined, { tag: "idg-button", kind: "slot", text: "A" }, CATALOGUE)).toBe(
      undefined,
    );
  });

  it("never makes a state the catalogue refuses: such an edit is a mistake in the page, and throws", () => {
    const icon = startState(ICON);
    expect(() =>
      editState(icon, { tag: "idg-icon", kind: "slot", text: "Text" }, CATALOGUE),
    ).toThrow("An edit of idg-icon made a state the catalogue refuses");
    expect(() =>
      editState(open, { tag: "idg-button", kind: "prop", name: "rows", value: "many" }, CATALOGUE),
    ).toThrow("An edit of idg-button made a state the catalogue refuses");
    expect(() =>
      editState(open, { tag: "idg-button", kind: "prop", name: "client", value: "x" }, CATALOGUE),
    ).toThrow("An edit of idg-button made a state the catalogue refuses");
  });
});
