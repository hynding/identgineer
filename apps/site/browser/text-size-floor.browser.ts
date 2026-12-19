import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./identity-demo-page";
import { LAYOUTS, PAGES, hydrated } from "./pages";

const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** The pages whose hero has a page heading, with the longest words in their headings. */
const HERO_PAGES = [
  "/docs/",
  "/features/",
  "/identity/",
  "/tracking/",
  "/components/",
  "/variations/",
  "/sandbox/",
  "/sandbox/brand/",
  "/sandbox/identity/",
] as const;

function componentOf(path: string): string {
  const found = PAGES.find((page) => page.path === path);
  if (!found) throw new Error(`No prerendered page at ${path}`);
  return found.component;
}

// A visitor raises the browser's text size to read more easily. A page's heading is held to a share
// of the hero, so that its longest word fits, and the hero narrows as the text grows (its gutters
// and padding grow with it): at 320px, from a little above the browser's own size up to 450%
// (Chrome's largest), it is still no smaller than at the browser's own size, in every layout and UX
// mode.
test("a page's heading at 320px is no smaller with the text at 125% to 450% than at 100%, in every layout and UX mode", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 320, height: 800 });
  const heading = (): Promise<number> =>
    page.evaluate(() => {
      const h1 = document.querySelector(".site-layout .page-hero h1");
      return h1 ? Number.parseFloat(getComputedStyle(h1).fontSize) : Number.NaN;
    });
  const found: string[] = [];
  for (const layout of LAYOUTS) {
    for (const ux of UX_MODES) {
      await page.goto(`/docs/?idg-layout=${layout}&idg-ux=${ux}`);
      await hydrated(page, "site-content-page");
      await setBrowserTextSize(page, 100);
      const base = await heading();
      expect(base, `${layout}/${ux}`).toBeGreaterThan(0);
      for (const percent of [125, 150, 300, 450]) {
        await setBrowserTextSize(page, percent);
        const size = await heading();
        if (!(size >= base - 0.05))
          found.push(
            `${layout}/${ux}: ${String(size)}px at ${String(percent)}%, ${String(base)}px at 100%`,
          );
      }
    }
  }
  expect(found).toEqual([]);
});

// Held at its size at the browser's own text size, a heading is wider than the hero that a very
// large text size leaves it; it breaks inside its words instead of being drawn past the hero.
for (const path of HERO_PAGES) {
  test(`the heading of ${path} at 320px stays inside its hero with the text at 300% to 450%, in every layout and UX mode`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 320, height: 800 });
    const found: string[] = [];
    for (const layout of LAYOUTS) {
      for (const ux of UX_MODES) {
        await page.goto(`${path}?idg-layout=${layout}&idg-ux=${ux}`);
        await hydrated(page, componentOf(path));
        for (const percent of [300, 350, 400, 450]) {
          await setBrowserTextSize(page, percent);
          const past = await page.evaluate(() => {
            const h1 = document.querySelector(".site-layout .page-hero h1");
            const hero = h1?.closest(".page-hero");
            if (!h1 || !hero) return Number.NaN;
            const text = document.createRange();
            text.selectNodeContents(h1);
            const boxes = [h1.getBoundingClientRect(), ...text.getClientRects()];
            const bounds = hero.getBoundingClientRect();
            const right = Math.min(bounds.right, document.documentElement.clientWidth);
            const left = Math.max(bounds.left, 0);
            return Math.max(0, ...boxes.flatMap((box) => [box.right - right, left - box.left]));
          });
          if (!(past <= 0.5))
            found.push(`${layout}/${ux} at ${String(percent)}%: ${String(past)}px past its hero`);
        }
      }
    }
    expect(found).toEqual([]);
  });
}
