import { describe, expect, it } from "vitest";
import {
  FIRST_SIZING,
  FRAME_FLOOR,
  drawn,
  frameBounds,
  frameHeight,
  heightReading,
  reported,
  resized,
  shownHeight,
  type FrameSizing,
} from "./frame-height.ts";

/** The bounds of a 1280 by 900 window: four fifths of 900. */
const BOUNDS = { floor: 128, cap: 720 } as const;

/** A report from the frame: the height its preview needs, the frame's height, the draw it is of. */
function report(height: number, viewport: number, draw: number) {
  return { height, viewport, draw };
}

describe("the frame's bounds", () => {
  it("are 128px at least and four fifths of the window's height at most, in whole pixels", () => {
    expect(FRAME_FLOOR).toBe(128);
    expect(frameBounds(900)).toEqual({ floor: 128, cap: 720 });
    expect(frameBounds(723)).toEqual({ floor: 128, cap: 578 });
    expect(frameBounds(722)).toEqual({ floor: 128, cap: 577 });
    expect(frameBounds(500)).toEqual({ floor: 128, cap: 400 });
  });

  it("never put the most below the least, in a window too short for both", () => {
    expect(frameBounds(150)).toEqual({ floor: 128, cap: 128 });
    expect(frameBounds(0)).toEqual({ floor: 128, cap: 128 });
  });
});

describe("what the frame reads of its height", () => {
  it("is the preview's box, rounded up, and the frame's own height", () => {
    expect(heightReading({ box: 221.3, frame: 600, visible: 600 })).toEqual({
      content: 222,
      viewport: 600,
    });
  });

  it("holds a sideways scrollbar below a preview wider than the frame, against the frame's whole height", () => {
    // idg-button with a word longer than a line, 360px window: the frame is 312px tall, of which
    // the sideways scrollbar takes 15px.
    expect(heightReading({ box: 296.6, frame: 312, visible: 297 })).toEqual({
      content: 312,
      viewport: 312,
    });
  });
});

describe("the height shown", () => {
  it("is the least before the frame has said anything", () => {
    expect(FIRST_SIZING).toEqual({ content: undefined, draw: 0, measuring: false });
    expect(shownHeight(FIRST_SIZING, BOUNDS)).toBe(128);
    expect(frameHeight(FIRST_SIZING, BOUNDS)).toBe(128);
  });

  it("is the content's height within the bounds: the least below it, the most above it", () => {
    const shown = (content: number) => shownHeight({ content, draw: 1, measuring: false }, BOUNDS);
    expect([0, 98, 127, 128, 129, 400, 719, 720, 721, 1235, 100_000].map(shown)).toEqual([
      128, 128, 128, 128, 129, 400, 719, 720, 720, 720, 720,
    ]);
  });

  it("is the height the frame is given too, but while it is measured at the most", () => {
    const sizing = { content: 400, draw: 3, measuring: false };
    expect(frameHeight(sizing, BOUNDS)).toBe(400);
    expect(frameHeight({ ...sizing, measuring: true }, BOUNDS)).toBe(720);
    expect(shownHeight({ ...sizing, measuring: true }, BOUNDS)).toBe(400);
    expect(frameHeight({ ...sizing, content: 2000 }, BOUNDS)).toBe(720);
  });
});

describe("the page's sizing of its frame", () => {
  it("measures each new state but one of text alone, from the most, and keeps measuring through text typed meanwhile", () => {
    const first = drawn(FIRST_SIZING, true);
    expect(first).toEqual({ content: undefined, draw: 1, measuring: true });
    const measured = reported(first, report(300, 720, 1), BOUNDS);
    expect(measured).toEqual({ content: 300, draw: 1, measuring: false });
    expect(drawn(measured, false)).toEqual({ content: 300, draw: 2, measuring: false });
    expect(drawn(drawn(measured, true), false)).toEqual({
      content: 300,
      draw: 3,
      measuring: true,
    });
  });

  it("takes, while it measures, only a report of the last draw made at the most", () => {
    const measuring: FrameSizing = { content: 300, draw: 4, measuring: true };
    // Made before the frame was given the most, of an earlier draw, or both.
    expect(reported(measuring, report(500, 300, 4), BOUNDS)).toBe(measuring);
    expect(reported(measuring, report(500, 720, 3), BOUNDS)).toBe(measuring);
    expect(reported(measuring, report(500, 721, 4), BOUNDS)).toBe(measuring);
    expect(reported(measuring, report(500, 719, 4), BOUNDS)).toBe(measuring);
    expect(reported(measuring, report(500, 720, 4), BOUNDS)).toEqual({
      content: 500,
      draw: 4,
      measuring: false,
    });
  });

  it("takes any report of the last draw once measured, whatever height the frame had, and none of an earlier draw", () => {
    const measured: FrameSizing = { content: 300, draw: 4, measuring: false };
    expect(reported(measured, report(1235, 300, 4), BOUNDS)).toEqual({
      content: 720,
      draw: 4,
      measuring: false,
    });
    expect(reported(measured, report(90, 720, 4), BOUNDS)).toEqual({
      content: 128,
      draw: 4,
      measuring: false,
    });
    expect(reported(measured, report(900, 300, 3), BOUNDS)).toBe(measured);
    expect(reported(measured, report(900, 300, 5), BOUNDS)).toBe(measured);
  });

  it("keeps a height reported within the bounds it was reported in, so a taller most shows none it never allowed", () => {
    const small = { floor: 128, cap: 480 };
    const measured = reported(
      { content: undefined, draw: 2, measuring: false },
      report(534, 480, 2),
      small,
    );
    expect(measured).toEqual({ content: 480, draw: 2, measuring: false });
    const measuring = resized(measured, small, BOUNDS);
    expect(shownHeight(measuring, BOUNDS)).toBe(480);
    expect(frameHeight(measuring, BOUNDS)).toBe(720);
    expect(shownHeight(measured, { floor: 128, cap: 300 })).toBe(300);
  });

  it("measures again from the most when the window changes it, and only then", () => {
    const measured: FrameSizing = { content: 300, draw: 4, measuring: false };
    expect(resized(measured, BOUNDS, { floor: 128, cap: 400 })).toEqual({
      content: 300,
      draw: 4,
      measuring: true,
    });
    expect(resized(measured, BOUNDS, { floor: 128, cap: 720 })).toBe(measured);
  });

  it("settles a preview as tall as the frame and its padding at the most from any height it had, in one step", () => {
    // A cover whose least height is the frame's: its content is the frame's height and 54px more.
    const follows = (viewport: number, draw: number) => report(viewport + 54, viewport, draw);
    for (const before of [128, 236, 423, 720]) {
      const measuring = drawn({ content: before, draw: 1, measuring: false }, true);
      expect(shownHeight(measuring, BOUNDS)).toBe(Math.min(before, 720));
      expect(frameHeight(measuring, BOUNDS)).toBe(720);
      const after = reported(measuring, follows(720, 2), BOUNDS);
      expect(shownHeight(after, BOUNDS)).toBe(720);
      expect(frameHeight(after, BOUNDS)).toBe(720);
      expect(reported(after, follows(720, 2), BOUNDS)).toEqual(after);
    }
  });
});
