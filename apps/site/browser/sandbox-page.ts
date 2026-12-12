import type { Frame, Page } from "@playwright/test";
import { BUNDLES } from "@identgineer/components/bundles";
import { readDocsFile } from "../src/reference/docs-file";
import { sandboxCatalogue } from "../src/sandbox/catalogue-build";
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

/**
 * Opens the variation bar, a disclosure that is closed until opened at every width, and leaves it
 * as it is when it is open.
 */
export async function revealBar(page: Page): Promise<void> {
  const summary = page.locator(".sandbox-bar > summary");
  await expect(summary).toBeVisible();
  if (
    !(await page.locator("details.sandbox-bar").evaluate((bar) => (bar as HTMLDetailsElement).open))
  )
    await summary.click();
  await expect(page.locator("details.sandbox-bar")).toHaveAttribute("open", "");
}

/** Closes the variation bar, as the visitor does, and leaves it as it is when it is closed. */
export async function concealBar(page: Page): Promise<void> {
  const summary = page.locator(".sandbox-bar > summary");
  await expect(summary).toBeVisible();
  if (await page.locator("details.sandbox-bar").evaluate((bar) => (bar as HTMLDetailsElement).open))
    await summary.click();
  await expect(page.locator("details.sandbox-bar")).not.toHaveAttribute("open", /.*/);
}

/** The booleans of the catalogue's components, with the default each has, if any. */
const BOOLEANS = sandboxCatalogue(readDocsFile(), BUNDLES).components.flatMap((entry) =>
  entry.props.flatMap((prop) =>
    prop.control.kind === "boolean"
      ? [
          {
            tag: entry.tag,
            name: prop.name,
            attribute: prop.attribute,
            fallback: prop.control.default,
          },
        ]
      : [],
  ),
);

/**
 * What the frame draws: the inner HTML of its preview's root, with the hydration class left out.
 * The frame sets a boolean as a property, which an element may not show as an attribute, so a
 * boolean the element holds as true, or as false against a default of true, is written after the
 * attributes it has, as the attribute that says the same.
 */
export function drawn(frame: Frame): Promise<string> {
  return frame.evaluate((booleans) => {
    const root = document.querySelector(".sandbox-frame-root");
    if (root === null) return "";
    const copy = root.cloneNode(true) as Element;
    const originals = [...root.querySelectorAll("*")];
    [...copy.querySelectorAll("*")].forEach((element, index) => {
      const original = originals[index] as unknown as Record<string, unknown>;
      for (const boolean of booleans) {
        if (boolean.tag !== element.localName || element.hasAttribute(boolean.attribute)) continue;
        const held = original[boolean.name];
        if (held === true) element.setAttribute(boolean.attribute, "");
        else if (held === false && boolean.fallback === true) {
          element.setAttribute(boolean.attribute, "false");
        }
      }
    });
    return copy.innerHTML.replace(/ class="hydrated"/g, "");
  }, BOOLEANS);
}

/**
 * Records each height the visitor sees the frame at, in `window.stageHeights` (the stage's, which
 * cuts the frame while it is measured), and each the page gives the frame, in `window.givenHeights`,
 * and keeps the frame's height reports, in `window.reportList`.
 */
export async function recordStageHeights(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const heights: number[] = [];
    const given: number[] = [];
    const reports: string[] = [];
    Object.assign(window, {
      stageHeights: heights,
      givenHeights: given,
      sizeReports: () => reports.length,
      reportList: () => reports.map((report) => JSON.parse(report) as unknown),
      repeatedReports: () =>
        reports.filter((report, index) => report === reports[index - 1]).length,
    });
    window.addEventListener(
      "message",
      (event) => {
        const data = event.data as {
          type?: unknown;
          height?: unknown;
          viewport?: unknown;
          draw?: unknown;
        };
        if (data.type === "size")
          reports.push(JSON.stringify([data.height, data.viewport, data.draw]));
      },
      true,
    );
    const watch = () => {
      const stage = document.querySelector(".sandbox-stage");
      if (stage === null) {
        requestAnimationFrame(watch);
        return;
      }
      new ResizeObserver(([entry]) => {
        const height = Math.round(entry?.contentRect.height ?? 0);
        if (height !== heights.at(-1)) heights.push(height);
      }).observe(stage);
      new MutationObserver(() => {
        given.push(Number(stage.querySelector(".sandbox-frame")?.getAttribute("height")));
      }).observe(stage, { attributes: true, attributeFilter: ["height"], subtree: true });
    };
    document.addEventListener("DOMContentLoaded", watch);
  });
}

/** The heights the visitor has seen the frame at, the first the prerendered one. */
export function stageHeights(page: Page): Promise<number[]> {
  return page.evaluate(() => (window as unknown as { stageHeights: number[] }).stageHeights);
}

/** Each height the page has given its frame, the most while it measures included. */
export function givenHeights(page: Page): Promise<number[]> {
  return page.evaluate(() => (window as unknown as { givenHeights: number[] }).givenHeights);
}

/** How many height reports the frame has sent that say the same as the one before. */
export function repeatedReports(page: Page): Promise<number> {
  return page.evaluate(() =>
    (window as unknown as { repeatedReports: () => number }).repeatedReports(),
  );
}

/** Each height report the page has heard from its frame: its height, the frame's and its number. */
export function reportList(page: Page): Promise<[number, number, number][]> {
  return page.evaluate(() =>
    (window as unknown as { reportList: () => [number, number, number][] }).reportList(),
  );
}

/** How many height reports the page has heard from its frame. */
export function sizeReports(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { sizeReports: () => number }).sizeReports());
}

/** The height the frame's preview needs: its box, and a sideways scrollbar below it. */
export function contentHeight(frame: Frame): Promise<number> {
  return frame.evaluate(
    () =>
      Math.ceil(
        document.querySelector(".sandbox-frame-root")?.getBoundingClientRect().height ?? 0,
      ) +
      window.innerHeight -
      document.documentElement.clientHeight,
  );
}

/** The height the visitor sees the frame at: the stage's, inside its border. */
export function shownHeight(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelector(".sandbox-stage")?.clientHeight ?? 0);
}

/** The frame's most height in the window as it now is: four fifths of it. */
export function capHeight(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.max(128, Math.floor(document.documentElement.clientHeight * 0.8)),
  );
}

/** Whether the frame's content scrolls inside it. */
export function scrollsInside(frame: Frame): Promise<boolean> {
  return frame.evaluate(
    () => document.documentElement.scrollHeight > document.documentElement.clientHeight,
  );
}

/** Whether the page is measuring its frame at the most, which it marks on the stage. */
function measuring(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.querySelector(".sandbox-stage")?.classList.contains("is-measuring") === true,
  );
}

/**
 * Brings the frame into view and waits until the page has measured it. The browser may put off
 * laying out a frame of another origin while it is out of view, and the measure ends only at a
 * report the frame makes once laid out at the most: until then the frame is at the most, whatever
 * height it ends at.
 */
export async function measured(page: Page): Promise<void> {
  await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
  await expect(page.locator(".sandbox-stage")).not.toHaveClass(/is-measuring/);
}

/**
 * Waits until the page has measured the frame, the frame is shown at the height its preview needs
 * within the bounds, and the frame has reported nothing for a whole second; returns that height.
 */
export async function settled(page: Page, frame: Frame): Promise<number> {
  const expected = async () =>
    Math.min(await capHeight(page), Math.max(128, await contentHeight(frame)));
  await expect
    .poll(
      async () => {
        const reports = await sizeReports(page);
        await page.waitForTimeout(1_000);
        return (
          (await sizeReports(page)) === reports &&
          !(await measuring(page)) &&
          (await shownHeight(page)) === (await expected())
        );
      },
      { intervals: [0], timeout: 10_000 },
    )
    .toBe(true);
  const height = await expected();
  expect(Number(await page.locator(".sandbox-frame").getAttribute("height"))).toBe(height);
  return height;
}

/** A default slot's text long enough to wrap to more lines in a narrower frame. */
export const LONG_TEXT =
  "A card's text that runs on for a while, so that it takes a few lines in a wide frame and more in a narrow one, as a paragraph of a real page would. ".repeat(
    3,
  );
