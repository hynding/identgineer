import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";

// A toast, and an embedded region holding one, placed in a box sized by its content (an inline
// block, a float, an absolutely positioned box, a start-aligned grid or flex item) has a sensible
// width of its own: wide enough to read, and no wider than a toast is drawn.

const BOXES = {
  "an inline block": "display: inline-block",
  "a float": "float: left",
  "an absolutely positioned box": "position: absolute; inset-block-start: 0; inset-inline-end: 0",
  "a start-aligned grid": "display: grid; justify-items: start",
  "a start-aligned flex column": "display: flex; flex-direction: column; align-items: flex-start",
} as const;

const MIN_WIDTH = 200;
const MAX_WIDTH = 26 * 16;

for (const [name, style] of Object.entries(BOXES)) {
  test(`a toast and an embedded region have a readable width in ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await page.evaluate((css) => {
      const make = (inner: Element) => {
        const box = document.createElement("div");
        box.className = "shrink-box";
        box.style.cssText = css;
        box.append(inner);
        document.body.prepend(box);
      };
      const toast = () => {
        const element = document.createElement("idg-toast");
        element.setAttribute("heading", "Saved");
        element.setAttribute("description", "Your changes are live.");
        element.setAttribute("duration", "0");
        return element;
      };
      make(toast());
      const region = document.createElement("idg-toast-region");
      region.setAttribute("embedded", "");
      region.append(toast());
      make(region);
    }, style);
    await hydrated(page);
    await settleFrames(page);
    const widths = await page.evaluate(() =>
      [...document.querySelectorAll(".shrink-box")].reverse().map((box) => {
        const toast = box.querySelector("idg-toast");
        if (!toast) throw new Error("no toast");
        return Math.round(toast.getBoundingClientRect().width);
      }),
    );
    for (const width of widths) {
      expect(width).toBeGreaterThanOrEqual(MIN_WIDTH);
      expect(width).toBeLessThanOrEqual(MAX_WIDTH);
    }
  });
}
