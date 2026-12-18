import { describe, expect, it } from "vitest";
import {
  FIRST_SIZING,
  FRAME_FLOOR,
  NEAR,
  drawn,
  frameBounds,
  frameHeight,
  heightReading,
  reported,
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
    expect(FIRST_SIZING).toEqual({ content: undefined, draw: 0, measuring: false, from: 128 });
    expect(shownHeight(FIRST_SIZING, BOUNDS)).toBe(128);
    expect(frameHeight(FIRST_SIZING, BOUNDS)).toBe(128);
  });

  it("is the content's height within the bounds: the least below it, the most above it", () => {
    const shown = (content: number) =>
      shownHeight({ content, draw: 1, measuring: false, from: 128 }, BOUNDS);
    expect([0, 98, 127, 128, 129, 400, 719, 720, 721, 1235, 100_000].map(shown)).toEqual([
      128, 128, 128, 128, 129, 400, 719, 720, 720, 720, 720,
    ]);
  });

  it("is the height the frame is given too, but while it is measured at the most", () => {
    const sizing = { content: 400, draw: 3, measuring: false, from: 400 };
    expect(frameHeight(sizing, BOUNDS)).toBe(400);
    expect(frameHeight({ ...sizing, measuring: true }, BOUNDS)).toBe(720);
    expect(shownHeight({ ...sizing, measuring: true }, BOUNDS)).toBe(400);
    expect(frameHeight({ ...sizing, content: 2000 }, BOUNDS)).toBe(720);
  });
});

describe("the page's sizing of its frame", () => {
  it("measures each new state but one of text alone, from the most, and keeps measuring through text typed meanwhile", () => {
    const first = drawn(FIRST_SIZING, true, BOUNDS);
    expect(first).toEqual({ content: undefined, draw: 1, measuring: true, from: 128 });
    const measured = reported(first, report(300, 720, 1), BOUNDS);
    expect(measured).toEqual({ content: 300, draw: 1, measuring: false, from: 128 });
    expect(drawn(measured, false, BOUNDS)).toEqual({
      content: 300,
      draw: 2,
      measuring: false,
      from: 300,
    });
    expect(drawn(drawn(measured, true, BOUNDS), false, BOUNDS)).toEqual({
      content: 300,
      draw: 3,
      measuring: true,
      from: 300,
    });
  });

  it("keeps, through a measure, the height the frame had before it, in the bounds it had then", () => {
    const measuring = drawn({ content: 300, draw: 1, measuring: false, from: 128 }, true, BOUNDS);
    expect(measuring.from).toBe(300);
    expect(drawn(measuring, true, { floor: 128, cap: 768 }).from).toBe(300);
    expect(drawn({ content: 1000, draw: 1, measuring: false, from: 128 }, true, BOUNDS).from).toBe(
      720,
    );
  });

  it("takes, while it measures, only a report of the last draw made nearer the most than the height before", () => {
    const measuring: FrameSizing = { content: 300, draw: 4, measuring: true, from: 300 };
    const taken = { content: 500, draw: 4, measuring: false, from: 300 };
    // Made before the frame was given the most, of an earlier draw, or both.
    expect(reported(measuring, report(500, 300, 4), BOUNDS)).toBe(measuring);
    expect(reported(measuring, report(500, 720, 3), BOUNDS)).toBe(measuring);
    expect(reported(measuring, report(500, 400, 4), BOUNDS)).toBe(measuring);
    // Halfway between: no nearer the most.
    expect(reported(measuring, report(500, 510, 4), BOUNDS)).toBe(measuring);
    expect(reported(measuring, report(500, 511, 4), BOUNDS)).toEqual(taken);
    for (const viewport of [717, 720, 723, 730]) {
      expect(reported(measuring, report(500, viewport, 4), BOUNDS)).toEqual(taken);
    }
  });

  it(`takes the first report of the draw when the most is within ${String(NEAR)}px of the height before, where none can tell them apart`, () => {
    expect(NEAR).toBe(16);
    for (const from of [704, 710, 736]) {
      const measuring: FrameSizing = { content: from, draw: 4, measuring: true, from };
      expect(reported(measuring, report(500, from, 4), BOUNDS)).toEqual({
        content: 500,
        draw: 4,
        measuring: false,
        from,
      });
      expect(reported(measuring, report(500, from, 3), BOUNDS)).toBe(measuring);
    }
    const apart: FrameSizing = { content: 703, draw: 4, measuring: true, from: 703 };
    expect(reported(apart, report(500, 703, 4), BOUNDS)).toBe(apart);
    expect(reported(apart, report(500, 712, 4), BOUNDS)).toEqual({
      ...apart,
      content: 500,
      measuring: false,
    });
  });

  it("ends every measure at a report with the frame within 8px of the most, and takes none within 8px of the height before when the two are more than 16px apart", () => {
    const heights = [0, 1, 50, 127, 128, 129, 300, 577, 600, 640, 703, 712, 719, 720, 721, 1000];
    for (let cap = 128; cap <= 1100; cap += 7) {
      for (const from of [
        ...heights,
        cap - 17,
        cap - 16,
        cap - 9,
        cap,
        cap + 9,
        cap + 16,
        cap + 17,
      ]) {
        const measuring: FrameSizing = { content: 300, draw: 4, measuring: true, from };
        const bounds = { floor: 128, cap };
        for (let off = -8; off <= 8; off += 0.5) {
          const label = `cap ${String(cap)}, from ${String(from)}`;
          const atTheMost = reported(measuring, report(500, cap + off, 4), bounds);
          expect(atTheMost.measuring, `${label}, at the most ${String(off)}`).toBe(false);
          if (Math.abs(cap - from) > NEAR) {
            const before = reported(measuring, report(500, from + off, 4), bounds);
            expect(before, `${label}, before ${String(off)}`).toBe(measuring);
          }
        }
      }
    }
  });

  it("takes any report of the last draw once measured, whatever height the frame had, and none of an earlier draw", () => {
    const measured: FrameSizing = { content: 300, draw: 4, measuring: false, from: 300 };
    expect(reported(measured, report(1235, 300, 4), BOUNDS)).toEqual({
      content: 720,
      draw: 4,
      measuring: false,
      from: 300,
    });
    expect(reported(measured, report(90, 720, 4), BOUNDS)).toEqual({
      content: 128,
      draw: 4,
      measuring: false,
      from: 300,
    });
    expect(reported(measured, report(900, 300, 3), BOUNDS)).toBe(measured);
    expect(reported(measured, report(900, 300, 5), BOUNDS)).toBe(measured);
  });

  it("keeps a height reported within the bounds it was reported in, so a taller most shows none it never allowed", () => {
    const small = { floor: 128, cap: 480 };
    const measured = reported(
      { content: undefined, draw: 2, measuring: false, from: 128 },
      report(534, 480, 2),
      small,
    );
    expect(measured).toEqual({ content: 480, draw: 2, measuring: false, from: 128 });
    const measuring = drawn(measured, true, small);
    expect(shownHeight(measuring, BOUNDS)).toBe(480);
    expect(frameHeight(measuring, BOUNDS)).toBe(720);
    expect(shownHeight(measured, { floor: 128, cap: 300 })).toBe(300);
  });

  // A measure left pending (the frame out of view) and the window grown meanwhile: the frame may
  // report once laid out at the most it was given first, before the new one. That report is not of
  // the new most, so it is not shown as a step on the way (issue 86, 96-3).
  it("takes no report made at the most the frame was given before the window grew, while it measures again", () => {
    const grown = { floor: 128, cap: 860 } as const;
    const measuring = drawn({ content: 300, draw: 1, measuring: false, from: 128 }, true, BOUNDS);
    const again = drawn(measuring, true, BOUNDS);
    expect(frameHeight(again, grown)).toBe(860);
    expect(reported(again, report(774, 720, again.draw), grown)).toBe(again);
    expect(reported(again, report(300, 300, again.draw), grown)).toBe(again);
    const taken = reported(again, report(914, 860, again.draw), grown);
    expect(taken.measuring).toBe(false);
    expect(shownHeight(taken, grown)).toBe(860);
  });

  it("settles a preview as tall as the frame and its padding at the most from any height it had, in one step", () => {
    // A cover whose least height is the frame's: its content is the frame's height and 54px more.
    const follows = (viewport: number, draw: number) => report(viewport + 54, viewport, draw);
    for (const before of [128, 236, 423, 720]) {
      const measuring = drawn(
        { content: before, draw: 1, measuring: false, from: 128 },
        true,
        BOUNDS,
      );
      expect(shownHeight(measuring, BOUNDS)).toBe(Math.min(before, 720));
      expect(frameHeight(measuring, BOUNDS)).toBe(720);
      const after = reported(measuring, follows(720, 2), BOUNDS);
      expect(shownHeight(after, BOUNDS)).toBe(720);
      expect(frameHeight(after, BOUNDS)).toBe(720);
      expect(reported(after, follows(720, 2), BOUNDS)).toEqual(after);
    }
  });
});
