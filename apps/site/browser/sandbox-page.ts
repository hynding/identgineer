import type { Frame, Page } from "@playwright/test";
import { expect } from "./fixtures";
import { hydrated } from "./pages";

// What the sandbox's browser suites share: opening the page, its frame and what the frame draws, and
// a record of the heights the page gives the frame.

export const FRAME_PATH = "/sandbox/frame/";

/** The preview frame of the page, once it is there. */
export async function previewFrame(page: Page): Promise<Frame> {
  await expect
    .poll(() => page.frames().some((frame) => frame.url().endsWith(FRAME_PATH)))
    .toBe(true);
  const frame = page.frames().find((candidate) => candidate.url().endsWith(FRAME_PATH));
  if (frame === undefined) throw new Error("the page has no preview frame");
  return frame;
}

/** Opens the sandbox at an address and waits until the frame has drawn what the page sent. */
export async function openSandbox(page: Page, address = "/sandbox/"): Promise<Frame> {
  await page.goto(address);
  await hydrated(page, "site-sandbox-page");
  await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
  return previewFrame(page);
}

/** What the frame draws: the outer HTML of its preview's root, with the hydration class left out. */
export function drawn(frame: Frame): Promise<string> {
  return frame.evaluate(() =>
    (document.querySelector(".sandbox-frame-root")?.innerHTML ?? "").replace(
      / class="hydrated"/g,
      "",
    ),
  );
}

/**
 * Records each new height the page gives its frame, in `window.frameHeights`, and each time it puts
 * the frame on a held stage, in `window.frameHolds`.
 */
export async function recordFrameHeights(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const heights: number[] = [];
    let holds = 0;
    let wasHeld = false;
    Object.assign(window, { frameHeights: heights, frameHolds: () => holds });
    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target as Element;
        if (!target.matches(".sandbox-frame")) continue;
        if (record.attributeName === "class") {
          // The class can be written more than once in a render, so a hold is counted as the frame
          // goes from not held to held, as last seen.
          const now = target.matches(".is-held");
          if (now && !wasHeld) holds++;
          wasHeld = now;
          continue;
        }
        const height = target.getAttribute("height");
        // Hydration writes the prerendered height again, which is no step.
        if (height !== record.oldValue) heights.push(Number(height));
      }
    }).observe(document, {
      attributes: true,
      attributeFilter: ["height", "class"],
      attributeOldValue: true,
      subtree: true,
    });
  });
}

export function frameHeights(page: Page): Promise<number[]> {
  return page.evaluate(() => (window as unknown as { frameHeights: number[] }).frameHeights);
}

/** How many times the page has put its frame on a held stage. */
export function frameHolds(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { frameHolds: () => number }).frameHolds());
}

/** The height the frame's preview takes, as the frame measures it. */
export function contentHeight(frame: Frame): Promise<number> {
  return frame.evaluate(() =>
    Math.ceil(document.querySelector(".sandbox-frame-root")?.getBoundingClientRect().height ?? 0),
  );
}

/** The height the frame is drawn at on the page. */
export async function drawnFrameHeight(page: Page): Promise<number> {
  return (await page.locator(".sandbox-frame").boundingBox())?.height ?? 0;
}

/** The height of a held stage in the window as it now is: 600px at most, and three quarters of it. */
export function stageHeight(page: Page): Promise<number> {
  return page.evaluate(() => Math.max(128, Math.min(600, window.innerHeight * 0.75)));
}

/** A default slot's text long enough to wrap to more lines in a narrower frame. */
export const LONG_TEXT =
  "A card's text that runs on for a while, so that it takes a few lines in a wide frame and more in a narrow one, as a paragraph of a real page would. ".repeat(
    3,
  );
