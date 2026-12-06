import { describe, expect, it } from "vitest";
import { FrameHeight, type HeightReading } from "./frame-height.ts";

/** Draws a state of the tag, then gives each reading in turn, and what was reported for each. */
function reports(tag: string, readings: readonly HeightReading[], height = new FrameHeight()) {
  height.drawn(tag);
  return readings.map((reading) => height.read(reading));
}

describe("what the frame says of its height", () => {
  it("reports its content's height once drawn, and again only when its content changes", () => {
    expect(
      reports("idg-card", [
        { content: 300, viewport: 128 },
        { content: 300, viewport: 300 },
        { content: 340, viewport: 300 },
        { content: 340, viewport: 300 },
      ]),
    ).toEqual([{ type: "size", height: 300 }, undefined, { type: "size", height: 340 }, undefined]);
  });

  it("says its content follows its height, once, when its height changed it, and then says nothing", () => {
    // A cover as tall as the frame and its padding: each height the page gives makes it taller.
    expect(
      reports("idg-cover", [
        { content: 452, viewport: 128 },
        { content: 776, viewport: 452 },
        { content: 924, viewport: 600 },
        { content: 950, viewport: 600 },
      ]),
    ).toEqual([{ type: "size", height: 452 }, { type: "follows-height" }, undefined, undefined]);
  });

  it("keeps saying so for the next state of that element while its content is taller than the frame", () => {
    const height = new FrameHeight();
    reports(
      "idg-cover",
      [
        { content: 452, viewport: 128 },
        { content: 776, viewport: 452 },
      ],
      height,
    );
    expect(reports("idg-cover", [{ content: 924, viewport: 600 }], height)).toEqual([
      { type: "follows-height" },
    ]);
    // A state that no longer fills the frame is reported, and then followed as any other.
    expect(
      reports(
        "idg-cover",
        [
          { content: 300, viewport: 600 },
          { content: 320, viewport: 600 },
        ],
        height,
      ),
    ).toEqual([
      { type: "size", height: 300 },
      { type: "size", height: 320 },
    ]);
  });

  it("forgets that content followed its height when it draws another element", () => {
    const height = new FrameHeight();
    reports(
      "idg-cover",
      [
        { content: 452, viewport: 128 },
        { content: 776, viewport: 452 },
      ],
      height,
    );
    expect(reports("idg-card", [{ content: 924, viewport: 600 }], height)).toEqual([
      { type: "size", height: 924 },
    ]);
  });
});
