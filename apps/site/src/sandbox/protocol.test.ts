import { describe, expect, it } from "vitest";
import { SANDBOX_LIMITS, type Catalogue, type CatalogueEntry } from "./catalogue.ts";
import { detailText } from "./detail-text.ts";
import {
  SANDBOX_PROTOCOL,
  SANDBOX_PROTOCOL_VERSION,
  readFrameMessage,
  readPageMessage,
  renderMessage,
  sandboxMessage,
} from "./protocol.ts";
import { checkState, startState, type SandboxState } from "./state.ts";

const BUTTON: CatalogueEntry = {
  tag: "idg-button",
  summary: "A button.",
  group: "Controls",
  props: [
    {
      name: "variant",
      attribute: "variant",
      description: "",
      control: { kind: "choice", options: ["primary", "ghost"], optional: false },
    },
  ],
  uncontrolled: [],
  events: [{ name: "idgPick", detail: "PickDetail" }],
  defaultSlot: true,
  slots: [
    { name: "", description: "", content: "label" },
    { name: "start", description: "", content: "icon" },
  ],
  start: { props: {}, slots: {} },
};
const CATALOGUE: Catalogue = { components: [BUTTON] };

const render = (overrides: Record<string, unknown> = {}) => ({
  protocol: SANDBOX_PROTOCOL,
  version: SANDBOX_PROTOCOL_VERSION,
  type: "render",
  variation: { theme: "ember", design: "glass", layout: "bento", ux: "focus", scheme: "dark" },
  preview: {
    tag: "idg-button",
    props: { variant: "ghost" },
    slots: { "": ["Hi ", { tag: "strong", props: {}, children: ["there"] }] },
  },
  draw: 3,
  fresh: false,
  ...overrides,
});

describe("what the frame makes of the page's messages", () => {
  it("draws a render the catalogue allows, in its variation", () => {
    expect(readPageMessage(render(), CATALOGUE)).toEqual({
      type: "render",
      variation: { theme: "ember", design: "glass", layout: "bento", ux: "focus", scheme: "dark" },
      preview: {
        tag: "idg-button",
        props: expect.objectContaining({ variant: "ghost" }) as unknown,
        slots: { "": ["Hi ", { tag: "strong", props: {}, children: ["there"] }] },
      },
      draw: 3,
      fresh: false,
    });
  });

  it("reads whether a render is to draw a new element, whatever the one drawn before", () => {
    const message = readPageMessage(render({ fresh: true }), CATALOGUE);
    expect(message?.type === "render" ? message.fresh : undefined).toBe(true);
  });

  it("leaves an axis that is not one to its default", () => {
    const message = readPageMessage(
      render({ variation: { theme: "<script>", design: "glass", __proto__: { ux: "focus" } } }),
      CATALOGUE,
    );
    expect(message?.type === "render" ? message.variation : undefined).toEqual({ design: "glass" });
  });

  it("reads a request for the height again with its number alone", () => {
    expect(
      readPageMessage(
        sandboxMessage({ type: "measure", draw: 7, preview: { tag: "x" } }),
        CATALOGUE,
      ),
    ).toEqual({ type: "measure", draw: 7 });
  });

  it.each([
    ["no draw", sandboxMessage({ type: "measure" })],
    ["a draw in parts", sandboxMessage({ type: "measure", draw: 1.5 })],
    ["a negative draw", sandboxMessage({ type: "measure", draw: -1 })],
    ["a draw as text", sandboxMessage({ type: "measure", draw: "7" })],
    [
      "a draw past counting",
      sandboxMessage({ type: "measure", draw: Number.MAX_SAFE_INTEGER + 2 }),
    ],
    ["another version", { ...sandboxMessage({ type: "measure", draw: 7 }), version: 3 }],
  ])("ignores a request for the height again with %s", (_, data) => {
    expect(readPageMessage(data, CATALOGUE)).toBeUndefined();
  });

  it.each([
    ["a string", "render"],
    ["null", null],
    ["a list", [render()]],
    ["another protocol", render({ protocol: "other" })],
    ["another version", render({ version: 3 })],
    ["a version as text", render({ version: "2" })],
    ["the first version", render({ version: 1 })],
    ["another type", render({ type: "eval" })],
    [
      "a message the frame sends",
      { protocol: SANDBOX_PROTOCOL, version: SANDBOX_PROTOCOL_VERSION, type: "ready" },
    ],
  ])("ignores %s", (_, data) => {
    expect(readPageMessage(data, CATALOGUE)).toBeUndefined();
  });

  it.each([
    ["no variation", render({ variation: undefined }), "malformed"],
    ["a variation that is a list", render({ variation: [] }), "malformed"],
    ["no draw", render({ draw: undefined }), "malformed"],
    ["a draw as text", render({ draw: "3" }), "malformed"],
    ["a negative draw", render({ draw: -1 }), "malformed"],
    ["a draw in parts", render({ draw: 1.5 }), "malformed"],
    ["no word on a new element", render({ fresh: undefined }), "malformed"],
    ["a new element asked as text", render({ fresh: "true" }), "malformed"],
    ["a new element asked as a number", render({ fresh: 1 }), "malformed"],
    ["a draw past counting", render({ draw: Number.MAX_SAFE_INTEGER + 2 }), "malformed"],
    [
      "an unknown tag",
      render({ preview: { tag: "script", props: {}, slots: {} } }),
      "unknown-state",
    ],
    [
      "an unknown property",
      render({ preview: { tag: "idg-button", props: { onclick: "x" }, slots: {} } }),
      "unknown-state",
    ],
    [
      "a value outside its choice",
      render({ preview: { tag: "idg-button", props: { variant: "<b>" }, slots: {} } }),
      "unknown-state",
    ],
    [
      "a huge slot",
      render({
        preview: { tag: "idg-button", props: {}, slots: { "": ["x".repeat(10_000_000)] } },
      }),
      "unknown-state",
    ],
    [
      "the first version's text in place of slots",
      render({ preview: { tag: "idg-button", props: {}, slot: "Hi" } }),
      "unknown-state",
    ],
    [
      "markup in a slot",
      render({
        preview: {
          tag: "idg-button",
          props: {},
          slots: { "": [{ tag: "img", props: { src: "x", onerror: "alert(1)" }, children: [] }] },
        },
      }),
      "unknown-state",
    ],
    [
      "a slot attribute on a slot's element",
      render({
        preview: {
          tag: "idg-button",
          props: {},
          slots: { "": [{ tag: "span", props: { slot: "start" }, children: ["x"] }] },
        },
      }),
      "unknown-state",
    ],
    [
      "content for a slot the component has not",
      render({ preview: { tag: "idg-button", props: {}, slots: { end: ["x"] } } }),
      "unknown-state",
    ],
    [
      "markup as an object",
      render({ preview: { tag: "idg-button", props: { variant: { html: "<b>" } }, slots: {} } }),
      "unknown-state",
    ],
  ])("refuses a render with %s, by a fixed word", (_, data, reason) => {
    expect(readPageMessage(data, CATALOGUE)).toEqual({ type: "refused", reason });
  });
});

describe("what the page makes of the frame's messages", () => {
  const from = (content: Record<string, unknown>) => sandboxMessage({ type: "x", ...content });

  it.each([
    [{ type: "ready" }, { type: "ready" }],
    [
      { type: "rendered", tag: "idg-button" },
      { type: "rendered", tag: "idg-button" },
    ],
    [
      { type: "size", height: 120.5, viewport: 600, draw: 3 },
      { type: "size", height: 120.5, viewport: 600, draw: 3 },
    ],
    [
      { type: "size", height: 0, viewport: 0, draw: 0, extra: "x" },
      { type: "size", height: 0, viewport: 0, draw: 0 },
    ],
    [
      { type: "event", tag: "idg-button", name: "idgPick", detail: '{"value": "<b>x</b>"}' },
      { type: "event", tag: "idg-button", name: "idgPick", detail: '{"value": "<b>x</b>"}' },
    ],
    [
      { type: "refused", reason: "malformed" },
      { type: "refused", reason: "malformed" },
    ],
  ])("reads %j", (content, expected) => {
    expect(readFrameMessage(from(content), BUTTON)).toEqual(expected);
  });

  it.each([
    ["no envelope", { type: "ready" }],
    ["another version", { ...sandboxMessage({ type: "ready" }), version: 0 }],
    ["a drawn other component", from({ type: "rendered", tag: "idg-link" })],
    ["a height as text", from({ type: "size", height: "100", viewport: 600, draw: 3 })],
    ["a negative height", from({ type: "size", height: -1, viewport: 600, draw: 3 })],
    [
      "an endless height",
      from({ type: "size", height: Number.POSITIVE_INFINITY, viewport: 600, draw: 3 }),
    ],
    ["a height past reason", from({ type: "size", height: 1e9, viewport: 600, draw: 3 })],
    ["no frame's height", from({ type: "size", height: 100, draw: 3 })],
    ["a negative frame's height", from({ type: "size", height: 100, viewport: -1, draw: 3 })],
    ["a frame's height past reason", from({ type: "size", height: 100, viewport: 1e9, draw: 3 })],
    ["no draw", from({ type: "size", height: 100, viewport: 600 })],
    ["a draw in parts", from({ type: "size", height: 100, viewport: 600, draw: 2.5 })],
    ["a negative draw", from({ type: "size", height: 100, viewport: 600, draw: -1 })],
    ["a height the frame follows, which is no more", from({ type: "follows-height" })],
    ["an undeclared event", from({ type: "event", tag: "idg-button", name: "click", detail: "" })],
    [
      "an event of another component",
      from({ type: "event", tag: "idg-link", name: "idgPick", detail: "" }),
    ],
    [
      "a detail that is not text",
      from({ type: "event", tag: "idg-button", name: "idgPick", detail: { a: 1 } }),
    ],
    [
      "a detail past its bound",
      from({
        type: "event",
        tag: "idg-button",
        name: "idgPick",
        detail: "x".repeat(SANDBOX_LIMITS.detail + 1),
      }),
    ],
    [
      "a refusal in words of its own",
      from({ type: "refused", reason: "<img src=x onerror=alert(1)>" }),
    ],
    ["an unknown type", from({ type: "navigate", to: "javascript:alert(1)" })],
  ])("ignores %s", (_, data) => {
    expect(readFrameMessage(data, BUTTON)).toBeUndefined();
  });
});

describe("an event's detail as text", () => {
  it("writes values as a reader would read them", () => {
    expect(
      detailText({
        value: "<b>x</b>",
        count: 2,
        on: true,
        nothing: null,
        gone: undefined,
        big: 3n,
      }),
    ).toBe(
      '{"value": "<b>x</b>", "count": 2, "on": true, "nothing": null, "gone": undefined, "big": 3n}',
    );
    expect(detailText(undefined)).toBe("undefined");
    expect(detailText([1, "two", () => 3, Symbol("s")])).toBe('[1, "two", function, Symbol]');
  });

  it("stops at a cycle, a depth and a count, and at its length", () => {
    const cycle: Record<string, unknown> = { a: 1 };
    cycle.self = cycle;
    expect(detailText(cycle)).toBe('{"a": 1, "self": (circular)}');
    // The same object twice, side by side, is no cycle.
    const shared = { id: 1 };
    expect(detailText({ first: shared, second: [shared, shared] })).toBe(
      '{"first": {"id": 1}, "second": [{"id": 1}, {"id": 1}]}',
    );
    expect(detailText({ a: { b: { c: { d: { e: 1 } } } } })).toBe(
      '{"a": {"b": {"c": {"d": {…}}}}}',
    );
    expect(detailText(Array.from({ length: 25 }, (_, i) => i))).toBe(
      `[${Array.from({ length: 20 }, (_, i) => String(i)).join(", ")}, …]`,
    );
    const long = detailText({ text: "x".repeat(100_000) });
    expect(long).toHaveLength(SANDBOX_LIMITS.detail);
    expect(long.endsWith("…")).toBe(true);
  });

  it("says a part it cannot read is unreadable", () => {
    const hostile = Object.defineProperty({}, "boom", {
      enumerable: true,
      get() {
        throw new Error("no");
      },
    });
    expect(detailText({ hostile })).toBe('{"hostile": (unreadable)}');
  });
});

describe("the page's render message, with a preview seen differently from the page", () => {
  const PAGE = {
    theme: "aurora",
    design: "flat",
    layout: "top-bar",
    ux: "comfortable",
    scheme: "light",
  } as const;
  const OPEN = startState(BUTTON);
  const seen = (look: object) => ({ ...OPEN, ...look }) as SandboxState;

  it("keeps the first protocol version: no message changes its shape", () => {
    expect(SANDBOX_PROTOCOL_VERSION).toBe(2);
    expect(renderMessage(PAGE, OPEN, 4, true)).toEqual({
      protocol: SANDBOX_PROTOCOL,
      version: 2,
      type: "render",
      variation: PAGE,
      preview: { tag: "idg-button", props: {}, slots: {} },
      draw: 4,
      fresh: true,
    });
  });

  it("carries the page's variation where the preview sets nothing, and the preview's where it does", () => {
    expect(renderMessage(PAGE, OPEN, 1, false).variation).toEqual(PAGE);
    expect(
      renderMessage(PAGE, seen({ variation: { design: "glass", scheme: "dark" } }), 1, false)
        .variation,
    ).toEqual({ ...PAGE, design: "glass", scheme: "dark" });
    expect(
      renderMessage(PAGE, seen({ variation: { scheme: "system" } }), 1, false).variation.scheme,
    ).toBe("system");
  });

  it("sends the frame no width and no variation inside the preview: it draws the component alone", () => {
    const message = renderMessage(
      PAGE,
      seen({ variation: { theme: "ember" }, width: 320 }),
      1,
      false,
    );
    expect(Object.keys(message.preview).sort()).toEqual(["props", "slots", "tag"]);
    expect(JSON.stringify(message)).not.toContain("320");
  });

  it("is read by the frame as the variation it carries, whole, and a preview it draws", () => {
    const message = renderMessage(
      PAGE,
      seen({ variation: { theme: "ember", layout: "bento" } }),
      9,
      true,
    );
    expect(readPageMessage(message, CATALOGUE)).toEqual({
      type: "render",
      variation: { ...PAGE, theme: "ember", layout: "bento" },
      preview: checkState({ tag: "idg-button", props: {}, slots: {} }, CATALOGUE),
      draw: 9,
      fresh: true,
    });
  });

  it("is read by the frame, whatever the page puts in the preview, as the component alone: a look in it is checked and not drawn", () => {
    const message = readPageMessage(
      render({
        variation: { theme: "tidal" },
        preview: {
          tag: "idg-button",
          props: {},
          slots: {},
          variation: { theme: "ember" },
          width: 320,
        },
      }),
      CATALOGUE,
    );
    expect(message?.type === "render" ? message.variation : undefined).toEqual({ theme: "tidal" });
    expect(message?.type === "render" ? Object.keys(message.preview).sort() : undefined).toEqual([
      "props",
      "slots",
      "tag",
    ]);
  });

  it.each([
    ["a width below the range", { width: 100 }],
    ["a width as text", { width: "320" }],
    ["a variation that is not a registry value", { variation: { theme: "nope" } }],
    ["a variation that is a list", { variation: [] }],
  ])("is refused by the frame for a preview with %s", (_what, look) => {
    expect(
      readPageMessage(
        render({ preview: { tag: "idg-button", props: {}, slots: {}, ...look } }),
        CATALOGUE,
      ),
    ).toEqual({ type: "refused", reason: "unknown-state" });
  });
});
