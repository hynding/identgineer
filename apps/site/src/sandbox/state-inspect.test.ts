import { describe, expect, it } from "vitest";
import { SANDBOX_LIMITS } from "./catalogue.ts";
import {
  checkState,
  decodeState,
  encodeState,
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

// Whether the token inspector is open is part of the sandbox's state, so a link shares it: written
// as `inspect=1` after the look, read back as untrusted text, checked wherever a state is, and
// changed by an edit like any other. The frame is never told: it draws the component alone.

const OPEN = startState(BUTTON);
const BASE = "v=1&component=idg-button&prop.variant=ghost&slot=Save";
const INSPECTING = { ...OPEN, inspect: true } as SandboxState;
const LOOKING = {
  ...INSPECTING,
  variation: { theme: "ember", scheme: "dark" },
  width: 390,
} as SandboxState;

const decoded = (fragment: string) => decodeState(`#${fragment}`, CATALOGUE, ICON);
const edit = (rest: object) => ({ tag: "idg-button", drawnIn: 0, ...rest }) as StateEdit;
const made = (current: SandboxState | undefined, change: StateEdit, generation = 0) => {
  const outcome = tryEdit(current, change, CATALOGUE, generation);
  return "state" in outcome ? outcome.state : outcome;
};

describe("the inspector in the address", () => {
  it("is written as inspect=1 after the look, and not at all where it is closed", () => {
    expect(encodeState(INSPECTING)).toBe(`${BASE}&inspect=1`);
    expect(encodeState(LOOKING)).toBe(
      `${BASE}&preview.theme=ember&preview.scheme=dark&preview.width=390&inspect=1`,
    );
    expect(encodeState(OPEN)).toBe(BASE);
  });

  it("reads back what was written, exactly, with nothing left out", () => {
    expect(decoded(encodeState(INSPECTING))).toEqual({ state: INSPECTING, dropped: 0 });
    expect(decoded(encodeState(LOOKING))).toEqual({ state: LOOKING, dropped: 0 });
    expect(decoded(BASE).state).not.toHaveProperty("inspect");
  });

  it("is read whatever the order of the settings, and from a link that names only the component", () => {
    expect(decoded(`${BASE}&inspect=1&preview.width=390`).state).toEqual({
      ...OPEN,
      width: 390,
      inspect: true,
    });
    // Only the component named: the example's start, with no setting read.
    expect(decoded("component=idg-button&inspect=1")).toEqual({ state: OPEN, dropped: 1 });
  });

  it("leaves out each spelling that is not exactly 1, and counts it, keeping the rest", () => {
    for (const value of ["0", "true", "", "01", "2", " 1", "1 ", "yes", "-1", "1.0", "on"]) {
      const { state, dropped } = decoded(`${BASE}&inspect=${encodeURIComponent(value)}`);
      expect({ value, dropped, closed: !("inspect" in state) }).toEqual({
        value,
        dropped: 1,
        closed: true,
      });
    }
  });

  it("leaves out a setting given twice, even twice the same", () => {
    expect(decoded(`${BASE}&inspect=1&inspect=1`)).toEqual({ state: OPEN, dropped: 2 });
  });

  it("is never taken for a property or a slot of the component, whatever its name", () => {
    expect(decoded(`${BASE}&prop.inspect=1`).dropped).toBe(1);
    expect(decoded(`${BASE}&Inspect=1`).dropped).toBe(1);
  });

  it("gives a state that does not have it no name for it at all", () => {
    expect(Object.keys(startState(BUTTON)).sort()).toEqual(["props", "slots", "tag"]);
    expect(Object.keys(decoded(BASE).state).sort()).toEqual(["props", "slots", "tag"]);
  });
});

describe("a state with the inspector as untrusted data", () => {
  it("is kept when it is open, and given without the name when it is not set", () => {
    expect(checkState(INSPECTING, CATALOGUE)).toEqual(INSPECTING);
    expect(checkState(OPEN, CATALOGUE)).toEqual(OPEN);
    expect(Object.keys(checkState(OPEN, CATALOGUE) ?? {}).sort()).toEqual([
      "props",
      "slots",
      "tag",
    ]);
  });

  it("refuses whole a value that is not open, as the address never writes closed", () => {
    for (const inspect of [false, "1", 1, null, {}, [], "true"]) {
      expect(checkState({ ...OPEN, inspect }, CATALOGUE), JSON.stringify(inspect)).toBeUndefined();
    }
  });
});

describe("an edit of the inspector", () => {
  it("opens it and closes it, leaving everything else as it is", () => {
    const opened = made(LOOKING, edit({ kind: "inspect", open: false })) as SandboxState;
    expect(opened).toEqual({ ...LOOKING, inspect: undefined });
    expect("inspect" in opened).toBe(false);
    expect(made(OPEN, edit({ kind: "inspect", open: true }))).toEqual(INSPECTING);
    expect(made(INSPECTING, edit({ kind: "inspect", open: true }))).toEqual(INSPECTING);
  });

  it("is kept by every other edit: a property, the content, the look", () => {
    const steps = [
      edit({ kind: "prop", name: "variant", value: "primary" }),
      edit({ kind: "variation", key: "theme", value: "tidal" }),
      edit({ kind: "width", value: 1024 }),
      edit({ kind: "follow" }),
    ];
    for (const step of steps) {
      expect((made(INSPECTING, step) as SandboxState).inspect, step.kind).toBe(true);
    }
  });

  it("is dropped as gone from a control drawn before the state now open was opened, or of another component", () => {
    expect(made(OPEN, edit({ kind: "inspect", open: true }), 1)).toEqual({ refused: "gone" });
    expect(made(OPEN, edit({ kind: "inspect", open: true, tag: "idg-icon" }))).toEqual({
      refused: "gone",
    });
    expect(made(undefined, edit({ kind: "inspect", open: true }))).toEqual({ refused: "gone" });
  });

  it("is made at exactly the address's length, and refused one character past it, though closing it always is made", () => {
    const holding = (letters: number): SandboxState => ({
      ...OPEN,
      slots: { "": ["€".repeat(875) + "a".repeat(letters)] },
    });
    // The edit adds `&inspect=1`: 10 characters of address.
    const fits = SANDBOX_LIMITS.fragment - encodeState(holding(0)).length - 10;
    const open = edit({ kind: "inspect", open: true });
    const ok = made(holding(fits), open) as SandboxState;
    expect(encodeState(ok).length).toBe(SANDBOX_LIMITS.fragment);
    expect(made(holding(fits + 1), open)).toEqual({ refused: "address" });
    expect(made(ok, edit({ kind: "inspect", open: false }))).toEqual(holding(fits));
  });

  it("comes back from the address exactly, every state the edits make", () => {
    let current: SandboxState = OPEN;
    for (const step of [
      edit({ kind: "inspect", open: true }),
      edit({ kind: "variation", key: "design", value: "glass" }),
      edit({ kind: "inspect", open: false }),
      edit({ kind: "inspect", open: true }),
      edit({ kind: "follow" }),
    ]) {
      current = made(current, step) as SandboxState;
      expect(decoded(encodeState(current))).toEqual({ state: current, dropped: 0 });
    }
  });
});

describe("the inspector across states", () => {
  it("is left out of the state sent to the frame, which draws only the component", () => {
    expect(withoutLook(LOOKING)).toEqual(OPEN);
    expect(Object.keys(withoutLook(LOOKING)).sort()).toEqual(["props", "slots", "tag"]);
  });

  it("goes with the visitor to the next component, as the look does, and a start has none", () => {
    expect(withLookOf(startState(ICON), LOOKING)).toEqual({
      ...startState(ICON),
      variation: LOOKING.variation,
      width: 390,
      inspect: true,
    });
    expect(withLookOf(startState(ICON), OPEN)).toEqual(startState(ICON));
    expect(withInspectOf(startState(ICON), INSPECTING)).toEqual({
      ...startState(ICON),
      inspect: true,
    });
    expect(withInspectOf(startState(ICON), OPEN)).toEqual(startState(ICON));
    expect(withInspectOf(startState(ICON), undefined)).toEqual(startState(ICON));
  });
});

describe("what changed from one state to the next, with the inspector", () => {
  it("is the inspector alone where nothing the frame is drawn from or the look differs", () => {
    expect(onlyInspectChanged(OPEN, INSPECTING)).toBe(true);
    expect(onlyInspectChanged(INSPECTING, OPEN)).toBe(true);
    expect(onlyInspectChanged(LOOKING, { ...LOOKING, inspect: undefined } as SandboxState)).toBe(
      true,
    );
  });

  it("is not where the inspector is as it was, or anything else differs with it", () => {
    expect(onlyInspectChanged(OPEN, OPEN)).toBe(false);
    expect(onlyInspectChanged(INSPECTING, INSPECTING)).toBe(false);
    expect(onlyInspectChanged(undefined, INSPECTING)).toBe(false);
    expect(onlyInspectChanged(OPEN, { ...INSPECTING, width: 390 })).toBe(false);
    expect(onlyInspectChanged(OPEN, { ...INSPECTING, props: { variant: "primary" } })).toBe(false);
    expect(onlyInspectChanged(OPEN, { ...INSPECTING, slots: { "": ["Other"] } })).toBe(false);
    expect(onlyInspectChanged(OPEN, { ...INSPECTING, tag: "idg-icon" })).toBe(false);
    expect(
      onlyInspectChanged(OPEN, { ...INSPECTING, variation: { theme: "ember" } } as SandboxState),
    ).toBe(false);
  });
});
