import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { LAYOUTS, hydrated } from "./pages";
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
 * after its own shadow tree), the page's content and last the footer. The home page's hero, the
 * first thing in its content, is taken at its own steps too (issue 140): its text before its
 * actions, and all of its text before the showcase beside or under it, in every layout.
 */
/**
 * The home page's own steps above the fold, besides its hero's actions and showcase below: each
 * block of the hero, each card of the showcase, and the first section's head, body and picture.
 */
const HOME_STEPS = [
  ["the hero with its eyebrow alone", '<h1 class="hero-title"'],
  ["the hero without its lede", '<p class="lede"'],
  ["the showcase's profile without its text", '<div class="profile-text"'],
  ["the showcase without its figure", '<idg-card class="showcase-stat'],
  ["the showcase without its palette", '<idg-card class="showcase-palette'],
  ["the first section without its body", '<div class="feature-body"'],
  ["the first section without its picture", '<figure class="feature-visual'],
  ["the first section's picture without its caption", "<figcaption"],
  ["the first section alone", '<section class="feature feature-tracking"'],
] as const;

const STEPS: readonly {
  readonly name: string;
  readonly before: string;
  /** Where the step is, when not on every page. */
  readonly path?: string;
  readonly looks?: readonly Look[];
}[] = [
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
  ...HOME_STEPS.map(([name, before]) => ({ name, before, path: "/", looks: everyLayout() })),
  {
    name: "the hero without its actions",
    before: '<idg-cluster class="hero-actions',
    path: "/",
    looks: everyLayout(),
  },
  {
    name: "the hero without its showcase",
    before: '<div class="hero-showcase"',
    path: "/",
    looks: everyLayout(),
  },
  // Issue 149: a button whose shadow tree has arrived but not its label.
  {
    name: "the hero's Surprise me button without its icon or label",
    before: '<idg-icon slot="start" class="sc-idg-icon-h hydrated" name="sparkles"',
    path: "/",
    looks: everyLayout(),
  },
  {
    name: "the hero's Surprise me button with its icon and not its label",
    before: "Surprise me</idg-button>",
    path: "/",
    looks: everyLayout(),
  },
];

const PAGES = [
  { path: "/", component: "site-home", hash: "" },
  { path: "/features/", component: "site-content-page", hash: "" },
  { path: "/sandbox/", component: "site-sandbox-page", hash: "#v=1&component=idg-button" },
] as const;

interface Look {
  readonly layout: string;
  readonly size: { readonly width: number; readonly height: number };
}

const LOOKS: readonly Look[] = [
  { layout: "top-bar", size: { width: 390, height: 844 } },
  { layout: "dashboard", size: { width: 1280, height: 800 } },
];

/** Each layout at a phone's width and at a laptop's. */
function everyLayout(): readonly Look[] {
  return LAYOUTS.flatMap((layout) => [
    { layout, size: { width: 390, height: 844 } },
    { layout, size: { width: 1280, height: 800 } },
  ]);
}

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
    for (const step of STEPS.filter((each) => each.path === undefined || each.path === path)) {
      for (const { layout, size } of step.looks ?? LOOKS) {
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
