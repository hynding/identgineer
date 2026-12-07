import { describe, expect, it } from "vitest";
import { FrameHeight, type HeightReading } from "./frame-height.ts";

// Every sequence below was recorded in Chromium with classic scrollbars shown (a scrollbar narrows
// the frame's content while it is taller than the frame), on the built sandbox in a 1280 by 720
// window unless it says otherwise: the readings the frame took, in order, as its preview's box and
// its own changed, and where a new state was drawn. Readings taken while a newly chosen element was
// still rendering, which the frame does not measure, are left out. The last test joins recorded
// sequences.

/** A reading: the content's height and the frame's. */
function reading(content: number, viewport: number): HeightReading {
  return { content, viewport };
}

/** A new state drawn: with only the slot's text changed, or anything else. */
const TEXT_DRAWN = { drawn: "text" } as const;
const STATE_DRAWN = { drawn: "state" } as const;

type Step = HeightReading | typeof TEXT_DRAWN | typeof STATE_DRAWN;

/** Gives each step in turn to a frame's height, and what was reported for each reading. */
function reports(steps: readonly Step[], height = new FrameHeight()) {
  return steps.flatMap((step) => {
    if ("drawn" in step) {
      height.drew(step.drawn === "text");
      return [];
    }
    return [height.read(step)];
  });
}

const size = (height: number) => ({ type: "size", height });
const FOLLOWS = { type: "follows-height" };

/** A cover as tall as the frame and its padding, drawn: one step to its height, then held. */
const COVER_HELD = [
  reading(182, 128),
  reading(236, 182),
  reading(236, 182),
  reading(594, 540),
  reading(594, 540),
];
const COVER_HELD_REPORTS = [size(182), FOLLOWS, undefined, undefined, undefined];

describe("what the frame says of its height", () => {
  it("reports a card's height once drawn, again as the window narrows and widens, and never says it follows", () => {
    expect(
      reports([
        reading(222, 128),
        reading(222, 222),
        reading(222, 222),
        // The window narrows to 360px: the text takes more lines. Once the frame is as tall as its
        // content its scrollbar goes, the content is wider, and so shorter.
        reading(585, 222),
        reading(585, 222),
        reading(534, 585),
        reading(534, 585),
        reading(534, 534),
        // The window widens to 1280px again.
        reading(222, 534),
        reading(222, 534),
        reading(222, 222),
      ]),
    ).toEqual([
      size(222),
      undefined,
      undefined,
      size(585),
      undefined,
      size(534),
      undefined,
      undefined,
      size(222),
      undefined,
      undefined,
    ]);
  });

  it("reports a sign-in form that rearranges as the window narrows and widens", () => {
    expect(
      reports([
        reading(303, 128),
        reading(303, 303),
        reading(303, 303),
        reading(287, 303),
        reading(287, 303),
        reading(287, 287),
        reading(303, 287),
        reading(303, 287),
        reading(303, 303),
        reading(303, 303),
      ]),
    ).toEqual([
      size(303),
      undefined,
      undefined,
      size(287),
      undefined,
      undefined,
      size(303),
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("reports content that grows by itself past the stage's height, and again once its scrollbar goes", () => {
    expect(
      reports([
        reading(222, 128),
        reading(222, 222),
        reading(222, 222),
        reading(1186, 222),
        reading(1158, 1186),
        reading(1158, 1186),
        reading(1158, 1158),
      ]),
    ).toEqual([size(222), undefined, undefined, size(1186), size(1158), undefined, undefined]);
  });

  it("holds a cover that grew by as much as the height the page gave it, through the window's height and its text, and lets it go for a fixed height", () => {
    expect(
      reports([
        ...COVER_HELD,
        // The window is 500px tall, and the stage three quarters of it; then 720px again.
        reading(429, 375),
        reading(429, 375),
        reading(594, 540),
        reading(594, 540),
        // Its least height set to `2xl`, a fixed 950px: reported, as when opened so.
        reading(950, 540),
        reading(950, 950),
        reading(950, 950),
        // Back to `screen`: one step to its height, which it grows past by as much, then held.
        reading(1004, 950),
        reading(1058, 1004),
        reading(1058, 1004),
        reading(594, 540),
        reading(594, 540),
        // Its least height set to `xs`.
        reading(214, 540),
        reading(214, 214),
      ]),
    ).toEqual([
      ...COVER_HELD_REPORTS,
      undefined,
      undefined,
      undefined,
      undefined,
      size(950),
      undefined,
      undefined,
      size(1004),
      FOLLOWS,
      undefined,
      undefined,
      undefined,
      size(214),
      undefined,
    ]);
  });

  it("lets a held cover go when it changes by itself and no longer fills the frame", () => {
    expect(reports([...COVER_HELD, reading(214, 540), reading(214, 214)])).toEqual([
      ...COVER_HELD_REPORTS,
      size(214),
      undefined,
    ]);
  });

  it("reports a sign-in form chosen after a held cover, at its own height", () => {
    expect(reports([...COVER_HELD, reading(303, 540), reading(303, 303)])).toEqual([
      ...COVER_HELD_REPORTS,
      size(303),
      undefined,
    ]);
  });

  it("holds a cover chosen after a tall card in two steps, from the card's height", () => {
    expect(
      reports([
        reading(222, 222),
        reading(222, 222),
        reading(591, 222),
        reading(591, 591),
        reading(591, 591),
        reading(645, 591),
        reading(699, 645),
        reading(699, 645),
        reading(594, 540),
        reading(594, 540),
      ]),
    ).toEqual([
      size(222),
      undefined,
      size(591),
      undefined,
      undefined,
      size(645),
      FOLLOWS,
      undefined,
      undefined,
      undefined,
    ]);
  });
  it("holds a cover whose text is taller than the stage, through its text typed in and the window's height, and lets it go for a fixed height, in a 360 by 500 window", () => {
    expect(
      reports([
        reading(648, 128),
        reading(696, 648),
        reading(696, 648),
        reading(648, 375),
        reading(648, 375),
        // " More" typed at the end of its text: one state drawn for each key, measured once drawn.
        TEXT_DRAWN,
        reading(668, 375),
        // The window is 720px tall, then 500px again.
        reading(668, 540),
        reading(668, 375),
        // Its least height set to `2xl`.
        STATE_DRAWN,
        reading(944, 375),
        reading(944, 944),
        reading(944, 944),
      ]),
    ).toEqual([
      size(648),
      FOLLOWS,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      size(944),
      undefined,
      undefined,
    ]);
  });

  it("lets a held cover go when it changes by itself after its text was typed in without a change of its height", () => {
    expect(
      reports([...COVER_HELD, TEXT_DRAWN, reading(594, 540), reading(214, 540), reading(214, 214)]),
    ).toEqual([...COVER_HELD_REPORTS, undefined, size(214), undefined]);
  });
});
