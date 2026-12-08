import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { settled } from "./misfits";
import { RECORDED_ROWS } from "./navigation-rows";
import { hydrated, inDejaVu } from "./pages";
import { ROWS_SWEEP_TAG } from "./parts";

// Nothing takes room the navigation had: in every layout whose navigation is a row of links, in four
// designs and every UX mode, the links take no more rows than recorded (`navigation-rows.ts`), at the
// widths where they just fit and across the range; and never more than two rows, at every 16px from
// 640 to 1920px.

const DESIGNS = ["default", "brutalist", "pixel", "editorial"] as const;
const ROW_LAYOUTS = ["top-bar", "magazine", "centered", "bento"] as const;
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);
/** The settled design: the links take one row, or two balanced ones, and never a third. */
const MOST_ROWS = 2;

function navigationRows(page: Page): Promise<number> {
  return page.evaluate(() => {
    const tops = new Set<number>();
    for (const link of document.querySelectorAll<HTMLElement>('a[slot="navigation"]')) {
      if (link.checkVisibility()) tops.add(Math.round(link.getBoundingClientRect().top));
    }
    return tops.size;
  });
}

for (const design of DESIGNS) {
  test(`${design}: the navigation takes no more rows than recorded`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/identity/");
    await hydrated(page, "site-content-page");
    const recorded = RECORDED_ROWS[(await inDejaVu(page)) ? "dejavu" : "inter"];
    await page.evaluate((value) => {
      if (value !== "default") document.documentElement.setAttribute("data-design", value);
    }, design);
    const problems: string[] = [];
    for (const [key, points] of Object.entries(recorded)) {
      const [keyDesign, layout, ux] = key.split(" ");
      if (keyDesign !== design || layout === undefined || ux === undefined) continue;
      await page.evaluate(
        ([layoutValue, uxValue]) => {
          document.documentElement.setAttribute("data-layout", layoutValue);
          document.documentElement.setAttribute("data-ux", uxValue);
        },
        [layout, ux] as const,
      );
      for (const point of points.split(" ")) {
        const [width, before] = point.split(":").map(Number);
        if (width === undefined || before === undefined) continue;
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const rows = await navigationRows(page);
        if (rows > MOST_ROWS) {
          problems.push(`${layout} ${ux} at ${String(width)}px: ${String(rows)} rows`);
        } else if (rows > before) {
          problems.push(
            `${layout} ${ux} at ${String(width)}px: ${String(rows)} rows, was ${String(before)}`,
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });
}

for (const design of DESIGNS) {
  test(
    `${design}: the navigation takes at most two rows at every width from 640 to 1920px`,
    { tag: ROWS_SWEEP_TAG },
    async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/identity/");
      await hydrated(page, "site-content-page");
      await page.evaluate((value) => {
        if (value !== "default") document.documentElement.setAttribute("data-design", value);
      }, design);
      const problems: string[] = [];
      for (const layout of ROW_LAYOUTS) {
        for (const ux of UX_MODES) {
          await page.evaluate(
            ([layoutValue, uxValue]) => {
              document.documentElement.setAttribute("data-layout", layoutValue);
              document.documentElement.setAttribute("data-ux", uxValue);
            },
            [layout, ux] as const,
          );
          // The rows are read as the layout's own rules draw them at each width, which a read of
          // the links' boxes lays out at once; no script of the page moves them.
          for (let width = 640; width <= 1920; width += 16) {
            await page.setViewportSize({ width, height: 900 });
            const rows = await navigationRows(page);
            if (rows > MOST_ROWS) {
              problems.push(`${layout} ${ux} at ${String(width)}px: ${String(rows)} rows`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
    },
  );
}
