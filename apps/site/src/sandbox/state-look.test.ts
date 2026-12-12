import { describe, expect, it } from "vitest";
import { SANDBOX_LIMITS } from "./catalogue.ts";
import {
  checkState,
  decodeState,
  encodeState,
  onlyTextChanged,
  startState,
  tryEdit,
  withLookOf,
  withoutLook,
  type SandboxState,
  type StateEdit,
} from "./state.ts";
import { BUTTON, CATALOGUE, ICON } from "./test-catalogue.ts";

// The preview's variation and width are part of the state, so they are written in the address, read
// back from it as untrusted text, checked wherever a state is, and changed by edits like any other.

const OPEN = startState(BUTTON);
const BASE = "v=1&component=idg-button&prop.variant=ghost&slot=Save";
const ALL = {
  ...OPEN,
  variation: { theme: "ember", design: "glass", layout: "bento", ux: "focus", scheme: "dark" },
  width: 768,
} as SandboxState;

const decoded = (fragment: string) => decodeState(`#${fragment}`, CATALOGUE, ICON);
const edit = (rest: object) => ({ tag: "idg-button", drawnIn: 0, ...rest }) as StateEdit;
const made = (current: SandboxState | undefined, change: StateEdit, generation = 0) => {
  const outcome = tryEdit(current, change, CATALOGUE, generation);
  return "state" in outcome ? outcome.state : outcome;
};

describe("the preview's look in the address", () => {
  it("is written after the content, each axis the preview sets in the registry's order, then the width", () => {
    expect(encodeState(ALL)).toBe(
      `${BASE}&preview.theme=ember&preview.design=glass&preview.layout=bento&preview.ux=focus&preview.scheme=dark&preview.width=768`,
    );
    expect(encodeState({ ...OPEN, variation: { scheme: "light", theme: "tidal" } })).toBe(
      `${BASE}&preview.theme=tidal&preview.scheme=light`,
    );
    expect(encodeState({ ...OPEN, width: 2560 })).toBe(`${BASE}&preview.width=2560`);
  });

  it("is not written where it is unset: following the page and fit are the default", () => {
    expect(encodeState(OPEN)).toBe(BASE);
    expect(encodeState({ ...OPEN, variation: {} })).toBe(BASE);
    expect(encodeState({ ...OPEN, variation: {}, width: undefined })).toBe(BASE);
  });

  it("reads back what was written, exactly, with nothing left out", () => {
    expect(decoded(encodeState(ALL))).toEqual({ state: ALL, dropped: 0 });
    const some = { ...OPEN, variation: { layout: "bento" } } as SandboxState;
    expect(decoded(encodeState(some))).toEqual({ state: some, dropped: 0 });
    const narrow = { ...OPEN, width: 240 } as SandboxState;
    expect(decoded(encodeState(narrow))).toEqual({ state: narrow, dropped: 0 });
  });

  it("gives a state with none of it no names for it at all, not empty ones", () => {
    const { state } = decoded(BASE);
    expect(Object.keys(state).sort()).toEqual(["props", "slots", "tag"]);
    expect(Object.keys(startState(BUTTON)).sort()).toEqual(["props", "slots", "tag"]);
  });

  it("keeps a value that is the registry's default: it is set, and does not follow the page", () => {
    const { state } = decoded(`${BASE}&preview.theme=aurora&preview.scheme=system`);
    expect(state.variation).toEqual({ theme: "aurora", scheme: "system" });
  });

  it("leaves out each setting it cannot use, and counts it, keeping the rest", () => {
    const cases: [string, number][] = [
      ["preview.theme=nope", 1],
      ["preview.theme=Ember", 1],
      ["preview.theme=glass", 1],
      ["preview.theme=", 1],
      ["preview.scheme=sepia", 1],
      ["preview.width=239", 1],
      ["preview.width=2561", 1],
      ["preview.width=0320", 1],
      ["preview.width=320.0", 1],
      ["preview.width=3.2e2", 1],
      ["preview.width=-320", 1],
      ["preview.width=%20320", 1],
      ["preview.width=fit", 1],
      ["preview.width=", 1],
      ["preview.width=" + "9".repeat(500), 1],
      ["preview.palette=ember", 1],
      ["preview.=ember", 1],
      ["preview=ember", 1],
      ["preview.__proto__=ember", 1],
      ["preview.constructor=ember", 1],
      ["preview.width.x=320", 1],
      ["Preview.width=320", 1],
      // A setting given twice is not used, as any other.
      ["preview.theme=ember&preview.theme=tidal", 2],
      ["preview.width=320&preview.width=768", 2],
    ];
    for (const [setting, count] of cases) {
      const { state, dropped } = decoded(`${BASE}&${setting}`);
      expect(dropped, setting).toBe(count);
      expect(state, setting).toEqual(OPEN);
      expect(Object.keys(state).sort(), setting).toEqual(["props", "slots", "tag"]);
    }
  });

  it("uses what is valid beside what is not, counting only the latter", () => {
    const { state, dropped } = decoded(
      `${BASE}&preview.theme=nope&preview.design=glass&preview.width=99&preview.scheme=dark`,
    );
    expect(dropped).toBe(2);
    expect(state.variation).toEqual({ design: "glass", scheme: "dark" });
    expect(state.width).toBeUndefined();
  });

  it("does not read the look of a link that is not in the format, or names no component", () => {
    expect(decoded("component=idg-button&preview.width=320")).toEqual({
      state: OPEN,
      dropped: 1,
    });
    expect(decoded("v=2&component=idg-button&preview.width=320&preview.theme=ember")).toEqual({
      state: OPEN,
      dropped: 3,
    });
    expect(decoded("v=1&preview.width=320&preview.theme=ember")).toEqual({
      state: startState(ICON),
      dropped: 3,
    });
  });

  it("never throws, whatever the address says, and always gives a state it would write back", () => {
    const hostile = [
      "preview.theme=%00",
      "preview.theme=%E0%A4%A",
      "preview.theme=%ED%A0%80",
      "preview.theme=" + "a".repeat(7_000),
      "preview.width=" + "1".repeat(7_000),
      "preview.theme[]=ember",
      "preview.theme%5B%5D=ember",
      "&&&&preview.theme&&=",
      "preview.theme=ember%26preview.width%3D320",
      "preview.theme=ember;preview.width=320",
      "preview.__proto__.polluted=1",
      "preview.theme=__proto__",
      "preview.theme=constructor",
      "preview.scheme=toString",
    ];
    for (const fragment of hostile) {
      const { state } = decoded(`${BASE}&${fragment}`);
      const again = decoded(encodeState(state));
      expect(again, fragment).toEqual({ state, dropped: 0 });
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("a state with a look as untrusted data", () => {
  it("is kept when its variation holds registry values only and its width is in range", () => {
    expect(checkState(ALL, CATALOGUE)).toEqual(ALL);
    expect(checkState({ ...OPEN, variation: { ux: "focus" } }, CATALOGUE)?.variation).toEqual({
      ux: "focus",
    });
  });

  it("is given without the names of a look that sets nothing", () => {
    const checked = checkState({ ...OPEN, variation: {}, width: undefined }, CATALOGUE);
    expect(checked).toBeDefined();
    expect(Object.keys(checked ?? {}).sort()).toEqual(["props", "slots", "tag"]);
  });

  it.each([
    ["a variation that is not an object", { variation: "ember" }],
    ["a variation that is a list", { variation: [] }],
    ["null as the variation", { variation: null }],
    ["a name the registry has not", { variation: { palette: "ember" } }],
    ["a value it has not", { variation: { theme: "nope" } }],
    ["a width below the range", { width: 239 }],
    ["a width above the range", { width: 2561 }],
    ["a width that is not whole", { width: 320.5 }],
    ["a width that is text", { width: "320" }],
    ["a width that is not a number", { width: Number.NaN }],
    ["null as the width", { width: null }],
  ])("is refused whole for %s", (_what, rest) => {
    expect(checkState({ ...OPEN, ...rest }, CATALOGUE)).toBeUndefined();
  });
});

describe("an edit of the preview's look", () => {
  it("sets one axis, and unsets it again, leaving the others as they are", () => {
    const themed = made(OPEN, edit({ kind: "variation", key: "theme", value: "ember" }));
    expect(themed).toEqual({ ...OPEN, variation: { theme: "ember" } });
    const both = made(
      themed as SandboxState,
      edit({ kind: "variation", key: "scheme", value: "dark" }),
    );
    expect(both).toEqual({ ...OPEN, variation: { theme: "ember", scheme: "dark" } });
    const unset = made(
      both as SandboxState,
      edit({ kind: "variation", key: "theme", value: undefined }),
    );
    expect(unset).toEqual({ ...OPEN, variation: { scheme: "dark" } });
    const none = made(
      unset as SandboxState,
      edit({ kind: "variation", key: "scheme", value: undefined }),
    );
    expect(none).toEqual(OPEN);
    expect(Object.keys(none as object).sort()).toEqual(["props", "slots", "tag"]);
  });

  it("follows the page in every axis at once, and keeps the width", () => {
    expect(made(ALL, edit({ kind: "follow" }))).toEqual({ ...OPEN, width: 768 });
    expect(made(OPEN, edit({ kind: "follow" }))).toEqual(OPEN);
  });

  it("sets the width, and unsets it to fit, leaving the variation as it is", () => {
    expect(made(ALL, edit({ kind: "width", value: 320 }))).toEqual({ ...ALL, width: 320 });
    const fit = made(ALL, edit({ kind: "width", value: undefined }));
    expect(fit).toEqual({ ...ALL, width: undefined });
    expect(Object.keys(fit as object)).not.toContain("width");
    expect(made(OPEN, edit({ kind: "width", value: 240 }))).toEqual({ ...OPEN, width: 240 });
    expect(made(OPEN, edit({ kind: "width", value: 2560 }))).toEqual({ ...OPEN, width: 2560 });
  });

  it("is kept by an edit of a property or of the slots' content, which do not change it", () => {
    const next = made(ALL, edit({ kind: "prop", name: "variant", value: "primary" }));
    expect(next).toEqual({ ...ALL, props: { variant: "primary" } });
    const typed = made(
      ALL,
      edit({ kind: "content", slot: "", edit: { op: "text", index: 0, text: "Go" } }),
    ) as SandboxState;
    expect(typed.variation).toEqual(ALL.variation);
    expect(typed.width).toBe(768);
  });

  it("is dropped as gone from a control drawn before the state now open was opened, or of another component", () => {
    const changes = [
      edit({ kind: "variation", key: "theme", value: "ember", drawnIn: 2 }),
      edit({ kind: "follow", drawnIn: 2 }),
      edit({ kind: "width", value: 320, drawnIn: 2 }),
    ];
    for (const change of changes) {
      expect(made(OPEN, change, 3)).toEqual({ refused: "gone" });
      expect(made(OPEN, change, 1)).toEqual({ refused: "gone" });
      expect(made(OPEN, { ...change, tag: "idg-icon" }, 2)).toEqual({
        refused: "gone",
      });
      expect(made(undefined, change, 2)).toEqual({ refused: "gone" });
      expect("state" in tryEdit(OPEN, change, CATALOGUE, 2)).toBe(true);
    }
  });

  it("leaves the state as it is for a text typed for the width that is no width, but only from a control of the state open", () => {
    const refused = edit({ kind: "width-refused", text: "2561" });
    expect(made(ALL, refused)).toEqual(ALL);
    expect(made(OPEN, refused)).toEqual(OPEN);
    expect(made(OPEN, { ...refused, drawnIn: 2 } as StateEdit, 3)).toEqual({ refused: "gone" });
    expect(made(OPEN, { ...refused, tag: "idg-icon" } as StateEdit)).toEqual({ refused: "gone" });
    expect(made(undefined, refused)).toEqual({ refused: "gone" });
  });

  it("is a mistake in the page, and throws, for a value the bar never offers", () => {
    const throws = (change: StateEdit) => {
      expect(() => tryEdit(OPEN, change, CATALOGUE, 0)).toThrow(
        "An edit of idg-button made a state the catalogue refuses",
      );
    };
    throws(edit({ kind: "variation", key: "theme", value: "nope" }));
    throws(edit({ kind: "variation", key: "theme", value: "glass" }));
    throws(edit({ kind: "variation", key: "palette", value: "ember" }));
    throws(edit({ kind: "variation", key: "__proto__", value: "ember" }));
    throws(edit({ kind: "width", value: 239 }));
    throws(edit({ kind: "width", value: 2561 }));
    throws(edit({ kind: "width", value: 300.5 }));
    throws(edit({ kind: "width", value: Number.NaN }));
    throws(edit({ kind: "width", value: "320" }));
  });

  it("is made at exactly the address's length, and refused one character past it", () => {
    const text = (length: number) => "€".repeat(875) + "a".repeat(length);
    const holding = (letters: number): SandboxState => ({
      ...OPEN,
      slots: { "": [text(letters)] },
    });
    // The width edit adds `&preview.width=768`: 18 characters of address.
    const fits = SANDBOX_LIMITS.fragment - encodeState(holding(0)).length - 18;
    expect(encodeState({ ...holding(fits), width: 768 }).length).toBe(SANDBOX_LIMITS.fragment);
    const width = edit({ kind: "width", value: 768 });
    const ok = made(holding(fits), width) as SandboxState;
    expect(encodeState(ok).length).toBe(SANDBOX_LIMITS.fragment);
    expect(made(holding(fits + 1), width)).toEqual({ refused: "address" });
    // Taking it off again is always made, which is what a visitor does to make room.
    expect(made(ok, edit({ kind: "width", value: undefined }))).toEqual(holding(fits));
  });

  it("comes back from the address exactly, every state the edits make", () => {
    let current: SandboxState = OPEN;
    const steps = [
      edit({ kind: "variation", key: "theme", value: "tidal" }),
      edit({ kind: "width", value: 1024 }),
      edit({ kind: "variation", key: "scheme", value: "system" }),
      edit({ kind: "variation", key: "theme", value: undefined }),
      edit({ kind: "width", value: undefined }),
      edit({ kind: "variation", key: "ux", value: "focus" }),
      edit({ kind: "follow" }),
    ];
    for (const step of steps) {
      current = made(current, step) as SandboxState;
      expect(decoded(encodeState(current))).toEqual({ state: current, dropped: 0 });
    }
    expect(current).toEqual(OPEN);
  });
});

describe("what changed from one state to the next, with a look", () => {
  const typed = (state: SandboxState): SandboxState => ({ ...state, slots: { "": ["Go"] } });

  it("is more than the slots' text where the width or any axis of the variation differs", () => {
    expect(onlyTextChanged(OPEN, typed(OPEN))).toBe(true);
    expect(onlyTextChanged(ALL, typed(ALL))).toBe(true);
    expect(onlyTextChanged(OPEN, typed({ ...OPEN, width: 320 }))).toBe(false);
    expect(onlyTextChanged({ ...OPEN, width: 320 }, typed(OPEN))).toBe(false);
    expect(onlyTextChanged(ALL, typed({ ...ALL, width: 769 }))).toBe(false);
    expect(onlyTextChanged(OPEN, typed({ ...OPEN, variation: { theme: "ember" } }))).toBe(false);
    expect(
      onlyTextChanged(
        { ...OPEN, variation: { theme: "ember" } },
        typed({ ...OPEN, variation: { theme: "tidal" } }),
      ),
    ).toBe(false);
    expect(onlyTextChanged({ ...OPEN, variation: { theme: "ember" } }, typed(OPEN))).toBe(false);
  });
});

describe("the look across states", () => {
  it("is given to the state of another component by withLookOf, and a start has none", () => {
    expect(withLookOf(startState(ICON), ALL)).toEqual({ ...startState(ICON), ...pickLook(ALL) });
    expect(withLookOf(startState(ICON), OPEN)).toEqual(startState(ICON));
    expect(withLookOf(startState(ICON), undefined)).toEqual(startState(ICON));
    expect(Object.keys(withLookOf(startState(ICON), OPEN)).sort()).toEqual([
      "props",
      "slots",
      "tag",
    ]);
  });

  it("is left out of the state sent to the frame, which draws only the component", () => {
    expect(withoutLook(ALL)).toEqual(OPEN);
    expect(Object.keys(withoutLook(ALL)).sort()).toEqual(["props", "slots", "tag"]);
  });
});

function pickLook(state: SandboxState) {
  return { variation: state.variation, width: state.width };
}
