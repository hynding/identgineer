import { expect, test } from "./fixtures";
import { LAYOUTS, hydrated } from "./pages";
import { settled } from "./misfits";

// The site's navigation wraps onto more rows where its links do not fit one, and never leaves a
// single link alone on the last row or splits a link across lines, in any layout, at any width
// from a tablet to a large desktop.

const WIDTHS = [820, 1024, 1152, 1280, 1440, 1920] as const;
const UX_MODES = ["comfortable", "spacious", "focus"] as const;

test("wraps the navigation without a link alone on a row or split, in every layout and width", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/components/");
  await hydrated(page, "site-content-page");
  const problems: string[] = [];
  for (const layout of LAYOUTS) {
    for (const ux of UX_MODES) {
      await page.evaluate(
        (look) => {
          for (const [name, value] of Object.entries(look)) {
            document.documentElement.setAttribute(`data-${name}`, value);
          }
        },
        { layout, ux },
      );
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const rows = await page.evaluate(() => {
          const links = [...document.querySelectorAll<HTMLElement>('a[slot="navigation"]')].filter(
            (link) => link.checkVisibility() && link.getBoundingClientRect().width > 0,
          );
          const split = links.filter((link) => {
            const range = document.createRange();
            range.selectNodeContents(link);
            return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1;
          });
          const counts = new Map<number, number>();
          for (const link of links) {
            const top = Math.round(link.getBoundingClientRect().top);
            counts.set(top, (counts.get(top) ?? 0) + 1);
          }
          return {
            split: split.map((link) => link.textContent),
            perRow: [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([, count]) => count),
          };
        });
        const where = `${layout}/${ux} at ${String(width)}px`;
        for (const link of rows.split) problems.push(`${where}: "${link ?? ""}" split`);
        const last = rows.perRow.at(-1);
        // A rail draws its links in a column, one to a row; that is not a wrap.
        const wraps = rows.perRow.some((count) => count > 1);
        if (wraps && rows.perRow.length > 1 && last === 1) {
          problems.push(`${where}: a link alone on the last row (${rows.perRow.join("+")})`);
        }
      }
    }
  }
  expect(problems).toEqual([]);
});
