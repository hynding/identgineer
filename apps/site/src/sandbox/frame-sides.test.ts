import { describe, expect, it } from "vitest";
import { FIRST_SIZING, frameBounds } from "./frame-height.ts";
import { FIRST_VIEW, sideOf, viewAfter, type FrameView } from "./frame-sides.ts";

// The compare view has two frames, each an isolated document that the page hears by its window
// alone. A message is the frame's whose window sent it, never the other's, and nothing else is heard;
// what a frame says changes its own view and nothing else.

const first = { name: "first window" } as unknown as Window;
const second = { name: "second window" } as unknown as Window;
const third = { name: "third window" } as unknown as Window;
const BOUNDS = frameBounds(1000);

describe("the side a message is from", () => {
  it("is the frame whose window sent it, from the opaque origin", () => {
    expect(sideOf(first, "null", { first, second })).toBe("first");
    expect(sideOf(second, "null", { first, second })).toBe("second");
  });

  it("is none for any other window, a message with no window, or another origin", () => {
    expect(sideOf(third, "null", { first, second })).toBe(undefined);
    expect(sideOf(null, "null", { first, second })).toBe(undefined);
    expect(sideOf(first, "https://identgineer.example", { first, second })).toBe(undefined);
    expect(sideOf(second, "", { first, second })).toBe(undefined);
  });

  it("is none for the second frame's window once that frame is gone, or before it is there", () => {
    expect(sideOf(second, "null", { first, second: undefined })).toBe(undefined);
    expect(sideOf(second, "null", { first, second: null })).toBe(undefined);
    expect(sideOf(first, "null", { first })).toBe("first");
  });

  it("is none for a message with no window while a frame has none either", () => {
    expect(sideOf(null, "null", { first: null, second: null })).toBe(undefined);
    expect(sideOf(null, "null", {})).toBe(undefined);
  });
});

describe("a frame's view after a message from it", () => {
  const silent: FrameView = { ...FIRST_VIEW, silent: true };

  it("is shown once the frame has drawn what it was sent, and no longer refused", () => {
    expect(
      viewAfter({ ...silent, refused: true }, { type: "rendered", tag: "idg-button" }, BOUNDS),
    ).toEqual({
      ...FIRST_VIEW,
      shown: true,
    });
  });

  it("says the frame refused a state, and keeps what it showed", () => {
    expect(
      viewAfter({ ...FIRST_VIEW, shown: true }, { type: "refused", reason: "malformed" }, BOUNDS),
    ).toEqual({
      ...FIRST_VIEW,
      shown: true,
      refused: true,
    });
  });

  it("takes a height report as the frame's sizing takes it", () => {
    const sizing = { ...FIRST_SIZING, draw: 2 };
    expect(
      viewAfter(
        { ...FIRST_VIEW, sizing },
        { type: "size", height: 300, viewport: 128, draw: 2 },
        BOUNDS,
      ),
    ).toEqual({ ...FIRST_VIEW, sizing: { ...sizing, content: 300 } });
    // A report of another message than the last is not taken.
    expect(
      viewAfter(
        { ...FIRST_VIEW, sizing },
        { type: "size", height: 300, viewport: 128, draw: 1 },
        BOUNDS,
      ),
    ).toEqual({ ...FIRST_VIEW, sizing });
  });

  it("is no longer silent once the frame says anything, and is otherwise as it was", () => {
    expect(viewAfter(silent, { type: "ready" }, BOUNDS)).toEqual(FIRST_VIEW);
    expect(
      viewAfter(
        silent,
        { type: "event", tag: "idg-button", name: "idgClick", detail: "{}" },
        BOUNDS,
      ),
    ).toEqual(FIRST_VIEW);
  });
});
