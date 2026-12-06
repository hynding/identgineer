import { describe, expect, it } from "vitest";
import { FrameHeight, type HeightReading } from "./frame-height.ts";

// Every sequence below was recorded in Chromium, on the built sandbox in a 1280 by 720 window: the
// readings the frame took, in order, as its preview's box and its own changed.

/** A reading: the content's height and width, the frame's height and width. */
function reading(
  content: number,
  contentWidth: number,
  viewport: number,
  viewportWidth: number,
): HeightReading {
  return { content, contentWidth, viewport, viewportWidth };
}

/** Draws a state of the tag, then gives each reading in turn, and what was reported for each. */
function reports(tag: string, readings: readonly HeightReading[], height = new FrameHeight()) {
  height.drawn(tag);
  return readings.map((each) => height.read(each));
}

const size = (height: number) => ({ type: "size", height });
const FOLLOWS = { type: "follows-height" };

describe("what the frame says of its height", () => {
  it("reports a card's height once drawn, again as the window narrows and widens, and never says it follows", () => {
    expect(
      reports("idg-card", [
        // Drawn, then the page gives the frame its height.
        reading(222, 1150, 128, 1150),
        reading(222, 1150, 222, 1150),
        // The window narrows: the frame is narrower, the text takes more lines.
        reading(289, 648, 222, 648),
        reading(289, 648, 222, 648),
        reading(289, 648, 289, 648),
        // The window widens again.
        reading(222, 1150, 289, 1150),
        reading(222, 1150, 289, 1150),
        reading(222, 1150, 222, 1150),
      ]),
    ).toEqual([
      size(222),
      undefined,
      size(289),
      undefined,
      undefined,
      size(222),
      undefined,
      undefined,
    ]);
  });

  it("reports a sign-in form that rearranges as the window narrows and widens", () => {
    expect(
      reports("idg-sign-in", [
        reading(303, 1150, 128, 1150),
        reading(303, 1150, 303, 1150),
        reading(303, 1150, 303, 1150),
        reading(288, 648, 303, 648),
        reading(288, 648, 303, 648),
        reading(288, 648, 288, 648),
        reading(303, 1150, 288, 1150),
        reading(303, 1150, 288, 1150),
        reading(303, 1150, 303, 1150),
      ]),
    ).toEqual([
      size(303),
      undefined,
      undefined,
      size(288),
      undefined,
      undefined,
      size(303),
      undefined,
      undefined,
    ]);
  });

  it("reports content that grows by itself past the stage's height, which the page then gives", () => {
    expect(
      reports("idg-card", [
        reading(222, 1150, 128, 1150),
        reading(222, 1150, 222, 1150),
        reading(222, 1150, 222, 1150),
        reading(1158, 1150, 222, 1150),
        reading(1158, 1150, 1158, 1150),
      ]),
    ).toEqual([size(222), undefined, undefined, size(1158), undefined]);
  });

  it("says once that content follows its height when it grew in answer to the height the page gave, and then nothing", () => {
    // A layout as tall as the frame and its padding: each height the page gives makes it taller.
    expect(
      reports("idg-layout", [
        reading(182, 1150, 128, 1150),
        reading(236, 1150, 182, 1150),
        reading(594, 1150, 540, 1150),
        reading(594, 1150, 540, 1150),
      ]),
    ).toEqual([size(182), FOLLOWS, undefined, undefined]);
  });

  it("keeps a cover held through a new state that still fills the frame, lets it go for one that does not, and holds it again in two steps", () => {
    const height = new FrameHeight();
    expect(
      reports(
        "idg-cover",
        [
          reading(182, 1150, 128, 1150),
          reading(236, 1150, 182, 1150),
          reading(594, 1150, 540, 1150),
          reading(594, 1150, 540, 1150),
        ],
        height,
      ),
    ).toEqual([size(182), FOLLOWS, undefined, undefined]);
    // Its text changed: drawn again, as tall as before.
    expect(reports("idg-cover", [reading(594, 1150, 540, 1150)], height)).toEqual([FOLLOWS]);
    // Its least height set to `xs`: it no longer fills the frame, which hugs it again.
    expect(
      reports("idg-cover", [reading(214, 1150, 540, 1150), reading(214, 1150, 214, 1150)], height),
    ).toEqual([size(214), undefined]);
    // Back to `screen`: one step to its height, which it grows past, then held.
    expect(
      reports(
        "idg-cover",
        [
          reading(268, 1150, 214, 1150),
          reading(322, 1150, 268, 1150),
          reading(322, 1150, 268, 1150),
          reading(594, 1150, 540, 1150),
          reading(594, 1150, 540, 1150),
        ],
        height,
      ),
    ).toEqual([size(268), FOLLOWS, undefined, undefined, undefined]);
  });

  it("forgets that content followed its height when it draws another element", () => {
    const height = new FrameHeight();
    reports(
      "idg-cover",
      [reading(182, 1150, 128, 1150), reading(236, 1150, 182, 1150), reading(594, 1150, 540, 1150)],
      height,
    );
    expect(reports("idg-card", [reading(222, 1150, 540, 1150)], height)).toEqual([size(222)]);
  });

  it("lets a held cover go when it changes by itself and no longer fills the frame", () => {
    expect(
      reports("idg-cover", [
        reading(182, 1150, 128, 1150),
        reading(236, 1150, 182, 1150),
        reading(594, 1150, 540, 1150),
        reading(594, 1150, 540, 1150),
        // Its own least height set to `xs`, by the element and not by the page.
        reading(214, 1150, 540, 1150),
        reading(214, 1150, 214, 1150),
      ]),
    ).toEqual([size(182), FOLLOWS, undefined, undefined, size(214), undefined]);
  });
});
