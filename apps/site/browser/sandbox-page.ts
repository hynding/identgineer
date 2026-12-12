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
 * Opens the variation bar where it is a disclosure, closed until opened, and leaves it as it is
 * where it is not: a window wide enough shows its controls at once and has no summary to click.
 * The bar follows the stage, whose height changes as the frame measures its page, so a press can
 * land where the summary was: it is tried again until the bar is open, and never pressed when it is.
 */
export async function revealBar(page: Page): Promise<void> {
  const summary = page.locator(".sandbox-bar > summary");
  const bar = page.locator("details.sandbox-bar");
  if (!(await summary.isVisible())) return;
  await expect(async () => {
    if (!(await bar.evaluate((element) => (element as HTMLDetailsElement).open))) {
      await summary.click({ timeout: 2_000 });
    }
    await expect(bar).toHaveAttribute("open", "", { timeout: 1_000 });
  }).toPass();
}
