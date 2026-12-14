import { describe, expect, it } from "vitest";
import {
  checkState,
  decodeState,
  encodeState,
  frameState,
  onlyInspectChanged,
  startState,
  tryEdit,
  withInspectOf,
  withLookOf,
  withoutLook,
  type SandboxState,
  type StateEdit,
} from "./state.ts";
import { BUTTON, CATALOGUE, ICON } from "./test-catalogue.ts";

// The compare view is part of the sandbox's state, so a link shares it: whether it is on
// (`compare=1`) and the second look's axes (`compare.<axis>`), written after the first look, read
// back as untrusted text, checked wherever a state is, and changed by edits like any other. Each
// frame is sent only its own look: `frameState` is what one side draws.

const OPEN = startState(BUTTON);
const BASE = "v=1&component=idg-button&prop.variant=ghost&slot=Save";
const COMPARING = { ...OPEN, compare: {} } as SandboxState;
const BOTH = {
  ...OPEN,
  variation: { theme: "tidal", scheme: "light" },
  width: 390,
  compare: {
    variation: { theme: "ember", design: "glass", layout: "bento", ux: "focus", scheme: "dark" },
  },
  inspect: true,
} as SandboxState;

const decoded = (fragment: string) => decodeState(`#${fragment}`, CATALOGUE, ICON);
const edit = (rest: object) => ({ tag: "idg-button", drawnIn: 0, ...rest }) as StateEdit;
const made = (current: SandboxState | undefined, change: StateEdit, generation = 0) => {
  const outcome = tryEdit(current, change, CATALOGUE, generation);
  return "state" in outcome ? outcome.state : outcome;
};
/** The second look an edit leaves, where it is made. */
const comparedAfter = (current: SandboxState, change: StateEdit) => {
  const outcome = tryEdit(current, change, CATALOGUE, 0);
  return "state" in outcome ? outcome.state.compare : outcome;
};

describe("the compare view in the address", () => {
  it("is written after the first look and its width, the second look's axes in the registry's order, before the inspector", () => {
    expect(encodeState(COMPARING)).toBe(`${BASE}&compare=1`);
    expect(encodeState(BOTH)).toBe(
      `${BASE}&preview.theme=tidal&preview.scheme=light&preview.width=390&compare=1&compare.theme=ember&compare.design=glass&compare.layout=bento&compare.ux=focus&compare.scheme=dark&inspect=1`,
    );
    expect(
      encodeState({ ...OPEN, compare: { variation: { scheme: "light", theme: "citrus" } } }),
    ).toBe(`${BASE}&compare=1&compare.theme=citrus&compare.scheme=light`);
  });

  it("is not written while it is off", () => {
    expect(encodeState(OPEN)).toBe(BASE);
    expect(encodeState({ ...OPEN, compare: undefined })).toBe(BASE);
  });

  it("reads back what was written, exactly, with nothing left out", () => {
    expect(decoded(encodeState(BOTH))).toEqual({ state: BOTH, dropped: 0 });
    expect(decoded(encodeState(COMPARING))).toEqual({ state: COMPARING, dropped: 0 });
    const some = { ...OPEN, compare: { variation: { ux: "compact" } } } as SandboxState;
    expect(decoded(encodeState(some))).toEqual({ state: some, dropped: 0 });
  });

  it("gives a state that does not compare no name for it, and one that compares with nothing set an empty one", () => {
    expect(Object.keys(decoded(BASE).state).sort()).toEqual(["props", "slots", "tag"]);
    expect(decoded(`${BASE}&compare=1`).state.compare).toEqual({});
    expect(Object.keys(decoded(`${BASE}&compare=1`).state.compare ?? { none: 1 })).toEqual([]);
  });

  it("keeps a second look's value that is the registry's default: it is set, and does not follow the page", () => {
    expect(
      decoded(`${BASE}&compare=1&compare.theme=aurora&compare.scheme=system`).state.compare,
    ).toEqual({ variation: { theme: "aurora", scheme: "system" } });
  });

  it("leaves out each setting it cannot use, and counts it, keeping the rest", () => {
    const cases: [string, number][] = [
      ["compare=0", 1],
      ["compare=true", 1],
      ["compare=", 1],
      ["compare=1&compare=1", 2],
      ["compare=1&compare.theme=nope", 1],
      ["compare=1&compare.theme=Ember", 1],
      ["compare=1&compare.theme=glass", 1],
      ["compare=1&compare.scheme=sepia", 1],
      ["compare=1&compare.theme=ember&compare.theme=ember", 2],
      ["compare=1&compare.width=390", 1],
      ["compare=1&compare.inspect=1", 1],
      ["compare=1&compare.", 1],
      ["compare=1&compare.__proto__=x", 1],
      ["compare=1&compare.constructor=ember", 1],
    ];
    for (const [rest, dropped] of cases) {
      const result = decoded(`${BASE}&${rest}`);
      expect(result.dropped, rest).toBe(dropped);
      expect(result.state.props, rest).toEqual(OPEN.props);
      expect(result.state.slots, rest).toEqual(OPEN.slots);
    }
    expect(decoded(`${BASE}&compare=1&compare.theme=nope&compare.design=glass`)).toEqual({
      state: { ...OPEN, compare: { variation: { design: "glass" } } },
      dropped: 1,
    });
  });

  it("leaves out the second look's axes where the address does not compare, and counts each", () => {
    expect(decoded(`${BASE}&compare.theme=ember&compare.design=glass`)).toEqual({
      state: OPEN,
      dropped: 2,
    });
    expect(decoded(`${BASE}&compare=0&compare.theme=ember`)).toEqual({ state: OPEN, dropped: 2 });
    expect(decoded(`${BASE}&compare.theme=ember&compare=1`)).toEqual({
      state: { ...OPEN, compare: { variation: { theme: "ember" } } },
      dropped: 0,
    });
  });

  it("keeps the first look, the width and the inspector apart from the second look", () => {
    const { state } = decoded(
      `${BASE}&compare.theme=ember&preview.theme=tidal&compare=1&preview.width=320&inspect=1`,
    );
    expect(state).toEqual({
      ...OPEN,
      variation: { theme: "tidal" },
      width: 320,
      compare: { variation: { theme: "ember" } },
      inspect: true,
    });
  });
});

describe("a compared state as untrusted data", () => {
  it("is taken whole where it is one the address could give", () => {
    expect(checkState(BOTH, CATALOGUE)).toEqual(BOTH);
    expect(checkState(COMPARING, CATALOGUE)).toEqual(COMPARING);
  });

  it("is refused whole where the compare view is anything else", () => {
    for (const compare of [
      true,
      1,
      "1",
      null,
      [],
      { variation: { theme: "nope" } },
      { variation: { width: 390 } },
      { variation: [] },
      { width: 390 },
      { inspect: true },
      { variation: { theme: "ember" }, other: 1 },
    ]) {
      expect(checkState({ ...OPEN, compare }, CATALOGUE), JSON.stringify(compare)).toBe(undefined);
    }
  });

  it("is given no name for an empty second look", () => {
    expect(checkState({ ...OPEN, compare: { variation: {} } }, CATALOGUE)).toEqual(COMPARING);
  });
});

describe("what each frame draws", () => {
  it("is the component with the first look for the first frame, and nothing of the second look", () => {
    expect(frameState(BOTH, "first")).toEqual({
      tag: OPEN.tag,
      props: OPEN.props,
      slots: OPEN.slots,
      variation: { theme: "tidal", scheme: "light" },
      width: 390,
    });
  });

  it("is the component with the second look and the shared width for the second frame", () => {
    expect(frameState(BOTH, "second")).toEqual({
      tag: OPEN.tag,
      props: OPEN.props,
      slots: OPEN.slots,
      variation: BOTH.compare?.variation,
      width: 390,
    });
    expect(frameState(COMPARING, "second")).toEqual(withoutLook(OPEN));
  });

  it("follows the page in the second frame where the second look sets nothing, not the first look's axes", () => {
    const firstSet = { ...BOTH, compare: {} } as SandboxState;
    expect(frameState(firstSet, "second")).toEqual({
      tag: OPEN.tag,
      props: OPEN.props,
      slots: OPEN.slots,
      width: 390,
    });
    const partly = { ...BOTH, compare: { variation: { design: "glass" } } } as SandboxState;
    expect(frameState(partly, "second")?.variation).toEqual({ design: "glass" });
  });

  it("is nothing for the second frame while the view does not compare", () => {
    expect(frameState(OPEN, "second")).toBe(undefined);
    expect(frameState({ ...BOTH, compare: undefined }, "second")).toBe(undefined);
  });

  it("is the same for the first frame whatever the second look is, and for both whether the inspector is open", () => {
    const other = { ...BOTH, compare: { variation: { theme: "citrus" } } } as SandboxState;
    expect(frameState(other, "first")).toEqual(frameState(BOTH, "first"));
    expect(frameState({ ...BOTH, inspect: undefined }, "second")).toEqual(
      frameState(BOTH, "second"),
    );
  });
});

describe("edits of the compare view", () => {
  it("turns it on with nothing set, and off forgetting the second look", () => {
    expect(made(OPEN, edit({ kind: "compare", on: true }))).toEqual(COMPARING);
    expect(made(BOTH, edit({ kind: "compare", on: false }))).toEqual({
      ...BOTH,
      compare: undefined,
    });
    expect(Object.keys(made(COMPARING, edit({ kind: "compare", on: false })))).not.toContain(
      "compare",
    );
  });

  it("keeps a second look already set when turned on again", () => {
    expect(made(BOTH, edit({ kind: "compare", on: true }))).toEqual(BOTH);
  });

  it("sets and unsets an axis of the second look alone, leaving the first look as it is", () => {
    const set = made(
      COMPARING,
      edit({ kind: "variation", second: true, key: "theme", value: "ember" }),
    );
    expect(set).toEqual({ ...OPEN, compare: { variation: { theme: "ember" } } });
    const first = made(
      { ...BOTH },
      edit({ kind: "variation", second: true, key: "design", value: undefined }),
    );
    expect(first).toEqual({
      ...BOTH,
      compare: { variation: { theme: "ember", layout: "bento", ux: "focus", scheme: "dark" } },
    });
    expect(made(BOTH, edit({ kind: "variation", key: "theme", value: "graphite" }))).toEqual({
      ...BOTH,
      variation: { theme: "graphite", scheme: "light" },
    });
  });

  it("puts every axis of the second look back to follow the page, and only those", () => {
    expect(made(BOTH, edit({ kind: "follow", second: true }))).toEqual({ ...BOTH, compare: {} });
    expect(made(BOTH, edit({ kind: "follow" }))).toEqual({
      ...BOTH,
      variation: undefined,
    });
  });

  it("keeps the compare view through every edit of the first look, the width, the inspector and the content", () => {
    expect(made(BOTH, edit({ kind: "width", value: 768 }))).toEqual({ ...BOTH, width: 768 });
    expect(comparedAfter(BOTH, edit({ kind: "inspect", open: false }))).toEqual(BOTH.compare);
    expect(comparedAfter(BOTH, edit({ kind: "prop", name: "variant", value: "primary" }))).toEqual(
      BOTH.compare,
    );
    expect(
      comparedAfter(
        BOTH,
        edit({ kind: "content", slot: "", edit: { op: "text", index: 0, text: "Go" } }),
      ),
    ).toEqual(BOTH.compare);
  });

  it("drops an edit of the second look while the view does not compare, as one from a control no longer there", () => {
    expect(
      made(OPEN, edit({ kind: "variation", second: true, key: "theme", value: "ember" })),
    ).toEqual({ refused: "gone" });
    expect(made(OPEN, edit({ kind: "follow", second: true }))).toEqual({ refused: "gone" });
  });

  it("drops a compare edit from a control drawn before the state now open was opened", () => {
    expect(made(OPEN, edit({ kind: "compare", on: true }), 1)).toEqual({ refused: "gone" });
    expect(
      made(COMPARING, edit({ kind: "variation", second: true, key: "theme", value: "ember" }), 1),
    ).toEqual({ refused: "gone" });
  });
});

describe("the compare view kept or not as another state is opened", () => {
  it("is kept with the look when another component is chosen", () => {
    expect(withLookOf(startState(ICON), BOTH).compare).toEqual(BOTH.compare);
    expect(withLookOf(startState(ICON), COMPARING).compare).toEqual({});
  });

  it("is not kept by a start again, which gives the look it holds, none", () => {
    expect(withInspectOf(startState(BUTTON), BOTH).compare).toBe(undefined);
  });

  it("does not count as the inspector alone changing", () => {
    expect(onlyInspectChanged(BOTH, { ...BOTH, inspect: undefined })).toBe(true);
    expect(onlyInspectChanged(OPEN, COMPARING)).toBe(false);
    expect(onlyInspectChanged(COMPARING, BOTH)).toBe(false);
  });
});
