import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";
import { SERVED_IN_TWO_ORIGIN, serveInTwo } from "./served-in-two";

/**
 * A browser paints what it has of a document while the rest is still arriving, as on a slow
 * connection or a slow CPU, whose parser stops for a frame wherever its time runs out. Each step
 * the parser can stop at is taken here on purpose: the document is held just before it, the page
 * given two frames to paint what it has, then the rest sent and the page hydrated. Nothing painted
 * may move after: a layout shift of any size fails.
 *
 * The steps are the shell's: its own tree is complete before anything slotted into it arrives,
 * then come the brand, the navigation and the two actions (each a button whose label or icon comes
 * after its own shadow tree), the page's content and last the footer.
 */
const STEPS = [
  { name: "the shell drawn, nothing in it yet", before: '<a slot="brand"' },
  {
    name: "the appearance button without its icon",
    before: '<idg-icon slot="start" class="sc-idg-icon-h hydrated" name="settings"',
  },
  { name: "the account link not yet there", before: "<site-account-link" },
  {
    name: "the account link without its icon",
    before: '<idg-icon slot="start" class="sc-idg-icon-h hydrated" name="user"',
  },
  { name: "the content without its first section's heading", before: "<h2" },
  { name: "everything but the footer", before: '<div slot="footer"' },
] as const;

const PAGES = [
  { path: "/", component: "site-home", hash: "" },
  { path: "/features/", component: "site-content-page", hash: "" },
  { path: "/sandbox/", component: "site-sandbox-page", hash: "#v=1&component=idg-button" },
] as const;

const LOOKS = [
  { layout: "top-bar", size: { width: 390, height: 844 } },
  { layout: "dashboard", size: { width: 1280, height: 800 } },
] as const;

/** Every layout shift, each with what moved, from the first paint on. */
async function recordShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const shifts: string[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          value: number;
          sources: readonly { previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[];
        };
        const box = ({ x, y, width, height }: DOMRectReadOnly) =>
          [x, y, width, height].map(Math.round).join(",");
        const moves = shift.sources.map(
          ({ previousRect, currentRect }) => `${box(previousRect)} to ${box(currentRect)}`,
        );
        shifts.push(`${shift.value.toFixed(4)}: ${moves.join("; ")}`);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

test.describe("the page as the parser reaches each step", () => {
  test.use({ baseURL: SERVED_IN_TWO_ORIGIN });
  for (const { path, component, hash } of PAGES) {
    for (const { layout, size } of LOOKS) {
      for (const step of STEPS) {
        test(`${path} in ${layout} at ${String(size.width)}x${String(size.height)} with ${step.name}: nothing moves`, async ({
          page,
        }) => {
          const served = await serveInTwo(path, step.before);
          try {
            await recordShifts(page);
            await page.setViewportSize(size);
            await page.goto(`${path}?idg-layout=${layout}${hash}`, { waitUntil: "commit" });
            // Polled by time: frames are what the page may not have yet.
            await page.waitForFunction(() => document.querySelector("body") !== null, null, {
              polling: 100,
            });
            // Two frames with what the page has so far, where the browser may paint: until the
            // shell's header is whole no frame may come, so the wait also ends after a second.
            await page.evaluate(
              () =>
                new Promise((resolve) => {
                  requestAnimationFrame(() => requestAnimationFrame(resolve));
                  setTimeout(resolve, 1000);
                }),
            );
            expect(await page.evaluate(() => document.readyState)).toBe("loading");
            served.release();
            await page.waitForLoadState("load");
            await hydrated(page, component);
            const shifts = await page.evaluate(
              () => (window as unknown as { shifts: string[] }).shifts,
            );
            expect(shifts).toEqual([]);
          } finally {
            await served.close();
          }
        });
      }
    }
  }
});
