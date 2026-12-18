import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./identity-demo-page";
import { LAYOUTS, hydrated } from "./pages";

const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

// A visitor raises the browser's text size to read more easily. A page's heading is held to a share
// of the hero, so that its longest word fits, and the hero narrows as the text grows (its gutters
// and padding grow with it): at 320px with the text at 300% and at 450% (Chrome's largest), it is
// still no smaller than at the browser's own size, in every layout and UX mode.
test("a page's heading at 320px is no smaller with the text at 300% and 450% than at 100%, in every layout and UX mode", async ({
  page,
}) => {
  test.setTimeout(180_000);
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
      for (const percent of [300, 450]) {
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
