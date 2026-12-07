import type { Frame, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { SANDBOX_SCROLLBARS_TAG } from "./parts";
import {
  LONG_TEXT,
  contentHeight,
  drawn,
  drawnFrameHeight,
  frameHeights,
  frameHolds,
  openSandbox,
  recordFrameHeights,
  stageHeight,
} from "./sandbox-page";

// The preview frame's height with classic scrollbars shown, as on most desktops but a Mac's: a
// scrollbar narrows the frame's content while it is taller than the frame, so a content that wraps
// changes its height as the scrollbar comes and goes. Playwright hides scrollbars unless told not
// to, so these run in a project of their own that shows them (playwright.config.ts).

const COVER = "v=1&component=idg-cover&prop.minHeight=screen";

/** Opens the sandbox with the frame in view, where the browser lays it out, and its heights recorded. */
async function openInView(page: Page, address: string): Promise<Frame> {
  await recordFrameHeights(page);
  const frame = await openSandbox(page, `/sandbox/#${address}`);
  await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
  return frame;
}

/** Whether the frame's content scrolls inside it. */
function scrollsInside(frame: Frame): Promise<boolean> {
  return frame.evaluate(
    () => document.documentElement.scrollHeight > document.documentElement.clientHeight,
  );
}

/** Waits until the frame is drawn at its content's height and stays there. */
async function hugs(page: Page, frame: Frame): Promise<number> {
  await expect
    .poll(async () => (await drawnFrameHeight(page)) === (await contentHeight(frame)))
    .toBe(true);
  await page.waitForTimeout(500);
  const height = await contentHeight(frame);
  expect(await drawnFrameHeight(page)).toBe(height);
  return height;
}

/** Waits until the frame is on the held stage of the window as it is, and stays there. */
async function held(page: Page): Promise<void> {
  await expect(page.locator(".sandbox-frame")).toHaveClass(/is-held/);
  await expect.poll(() => drawnFrameHeight(page)).toBe(await stageHeight(page));
  await page.waitForTimeout(500);
  expect(await drawnFrameHeight(page)).toBe(await stageHeight(page));
}

test.describe("the sandbox's frame with scrollbars shown", { tag: SANDBOX_SCROLLBARS_TAG }, () => {
  test("hugs a card whose text wraps as the window narrows to 360px and widens again, never holding it", async ({
    page,
  }) => {
    const frame = await openInView(
      page,
      `v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
    );
    const wide = await hugs(page, frame);
    await page.setViewportSize({ width: 360, height: 720 });
    const narrow = await hugs(page, frame);
    expect(narrow).toBeGreaterThan(wide);
    expect(await scrollsInside(frame)).toBe(false);
    const afterNarrowing = await frameHeights(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    expect(await hugs(page, frame)).toBe(wide);
    expect(await scrollsInside(frame)).toBe(false);
    // Narrowed: a step to the content as wide as the frame less its scrollbar, and one more once the
    // frame is as tall and the scrollbar goes, or the one step where both are the same. Widened: one.
    const steps = afterNarrowing.slice(1);
    expect(afterNarrowing).toEqual([wide, ...steps]);
    expect(steps.at(-1)).toBe(narrow);
    expect(steps.length === 1 || steps.length === 2).toBe(true);
    expect(await frameHeights(page)).toEqual([...afterNarrowing, wide]);
    expect(await frameHolds(page)).toBe(0);
  });

  test("draws a button whose word is wider than the frame whole, its sideways scrollbar below it, and never holds it", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 720 });
    const frame = await openInView(page, `v=1&component=idg-button&slot=${"W".repeat(150)}`);
    /** The height that shows the preview whole: its box's and the sideways scrollbar's below it. */
    const whole = () =>
      frame.evaluate(
        () =>
          Math.ceil(
            document.querySelector(".sandbox-frame-root")?.getBoundingClientRect().height ?? 0,
          ) +
          window.innerHeight -
          document.documentElement.clientHeight,
      );
    await expect.poll(async () => (await drawnFrameHeight(page)) === (await whole())).toBe(true);
    await page.waitForTimeout(500);
    const height = await whole();
    expect(await drawnFrameHeight(page)).toBe(height);
    expect(
      await frame.evaluate(() => ({
        sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        bar: window.innerHeight > document.documentElement.clientHeight,
      })),
    ).toEqual({ sideways: true, bar: true });
    expect(await scrollsInside(frame)).toBe(false);
    // A step to the preview as wide as the frame less its scrollbar, and one more once the frame is
    // as tall and that scrollbar goes, or the one step where both are the same.
    const heights = await frameHeights(page);
    expect(heights.at(-1)).toBe(height);
    expect(heights.length === 1 || heights.length === 2).toBe(true);
    expect(await frameHolds(page)).toBe(0);
  });

  test("lets a held cover go for a sign-in form, drawn at its own height with no room left over", async ({
    page,
  }) => {
    const frame = await openInView(page, COVER);
    await held(page);
    await page.getByRole("button", { name: "Try idg-sign-in" }).click();
    await expect.poll(() => drawn(frame)).toContain("<idg-sign-in");
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    await expect(page.locator(".sandbox-frame")).not.toHaveClass(/is-held/);
    const form = await hugs(page, frame);
    expect(await scrollsInside(frame)).toBe(false);
    const heights = await frameHeights(page);
    expect(heights.at(-1)).toBe(form);
    expect(await frameHolds(page)).toBe(1);
  });

  test("keeps a held stage at three quarters of the window's height as the window changes, without a step", async ({
    page,
  }) => {
    await openInView(page, COVER);
    await held(page);
    const heights = await frameHeights(page);
    await page.setViewportSize({ width: 1280, height: 500 });
    await held(page);
    expect(await drawnFrameHeight(page)).toBe(375);
    await page.setViewportSize({ width: 1280, height: 720 });
    await held(page);
    expect(await drawnFrameHeight(page)).toBe(540);
    expect(await frameHeights(page)).toEqual(heights);
    expect(await frameHolds(page)).toBe(1);
  });

  test("lets a held cover go when its least height becomes a fixed one, and holds it again when it follows the screen once more", async ({
    page,
  }) => {
    const frame = await openInView(page, COVER);
    await held(page);
    const minHeight = page.locator(".sandbox-controls").getByRole("combobox", {
      name: "minHeight",
      exact: true,
    });
    await minHeight.selectOption({ label: "2xl" });
    await expect(page.locator(".sandbox-frame")).not.toHaveClass(/is-held/);
    const fixed = await hugs(page, frame);
    expect(fixed).toBeGreaterThan(600);
    await minHeight.selectOption({ label: "screen" });
    await held(page);
    expect(await frameHolds(page)).toBe(2);
    await minHeight.selectOption({ label: "xs" });
    await expect(page.locator(".sandbox-frame")).not.toHaveClass(/is-held/);
    expect(await hugs(page, frame)).toBeLessThan(await stageHeight(page));
  });

  test("holds a cover chosen after a sign-in form in two steps, from the form's height", async ({
    page,
  }) => {
    const frame = await openInView(page, "component=idg-sign-in");
    const form = await hugs(page, frame);
    await page.evaluate((address) => {
      location.hash = address;
    }, COVER);
    await expect.poll(() => drawn(frame)).toContain("<idg-cover");
    await held(page);
    const heights = await frameHeights(page);
    // One step to the cover's height, which grows with the frame by as much, then the stage.
    expect(heights).toEqual([form, heights[1], await stageHeight(page)]);
    expect(heights[1]).toBeGreaterThan(form);
  });
  test("holds a cover whose text is taller than the stage, in a phone's window, in two steps, and keeps it held as its text is typed in", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 500 });
    const text = "A cover's text that runs on and on, line after line. ".repeat(18);
    const frame = await openInView(page, `${COVER}&slot=${encodeURIComponent(text)}`);
    await held(page);
    // Its text alone is taller than the stage, so it scrolls there.
    expect(await contentHeight(frame)).toBeGreaterThan(await stageHeight(page));
    const heights = await frameHeights(page);
    expect(heights).toEqual([heights[0], await stageHeight(page)]);
    const slot = page.getByRole("textbox", { name: "Default slot", exact: true });
    await slot.press("End");
    await page.keyboard.type(" More");
    await expect.poll(() => drawn(frame)).toContain("More");
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    await held(page);
    expect(await frameHeights(page)).toEqual(heights);
    expect(await frameHolds(page)).toBe(1);
    // Changed by itself afterwards, to a short text and a least height that no longer follows the
    // frame's: let go.
    await frame.evaluate(() => {
      const cover = document.querySelector(".sandbox-frame-root > *");
      cover?.setAttribute("min-height", "xs");
      if (cover !== null) cover.textContent = "Short";
    });
    await expect(page.locator(".sandbox-frame")).not.toHaveClass(/is-held/);
    await hugs(page, frame);
  });
});
