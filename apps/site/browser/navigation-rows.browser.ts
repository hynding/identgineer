import { expect, test } from "./fixtures";
import { settled } from "./misfits";
import { MAIN_ROWS } from "./navigation-rows";
import { hydrated, inDejaVu } from "./pages";

// The bar's actions take no room the navigation had: in every layout whose navigation is a row of
// links, in four designs and every UX mode, the links take no more rows than they did before the
// account's link joined the actions, at the widths where they just fit and across the range.

const DESIGNS = ["default", "brutalist", "pixel", "editorial"] as const;

for (const design of DESIGNS) {
  test(`${design}: the navigation takes no more rows than before the account's link joined the bar`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/identity/");
    await hydrated(page, "site-content-page");
    const recorded = MAIN_ROWS[(await inDejaVu(page)) ? "dejavu" : "inter"];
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
        const rows = await page.evaluate(() => {
          const tops = new Set<number>();
          for (const link of document.querySelectorAll<HTMLElement>('a[slot="navigation"]')) {
            if (link.checkVisibility()) tops.add(Math.round(link.getBoundingClientRect().top));
          }
          return tops.size;
        });
        if (rows > before) {
          problems.push(
            `${layout} ${ux} at ${String(width)}px: ${String(rows)} rows, was ${String(before)}`,
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });
}
