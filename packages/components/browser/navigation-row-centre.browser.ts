import { expect, test } from "./fixtures";
import { DEFAULT_WIDTH, frames, openShell } from "./layout-shell-page";

// Where the navigation wraps onto more rows, every row is centred in it: the room left at the start
// of a row is the room left at its end, the first row's and the last's as much as the rows between.
// The layouts that centre the rows are the ones whose navigation is in the bar and neither keeps one
// row (the top bar) nor a column (a rail, the dashboard's).
for (const direction of ["ltr", "rtl"] as const) {
  for (const layout of ["bento", "magazine", "centered"]) {
    test(`${layout}, ${direction}: every row of a wrapped navigation is centred`, async ({
      page,
    }) => {
      await openShell(page, { width: DEFAULT_WIDTH, layout, direction });
      await page.evaluate(() => {
        const host = document.getElementById("shell");
        for (let index = 0; index < 14; index += 1) {
          const link = document.createElement("a");
          link.slot = "navigation";
          link.href = `#more-${String(index)}`;
          link.textContent = `Another section ${"x".repeat(index % 5)}`;
          host?.append(link);
        }
      });
      await frames(page, 3);
      const rows = await page.locator("#shell").evaluate((host) => {
        const navigation = host.shadowRoot?.querySelector<HTMLElement>('[part="navigation"]');
        if (!navigation) throw new Error("missing");
        const style = getComputedStyle(navigation);
        const box = navigation.getBoundingClientRect();
        const start =
          box.left +
          Number.parseFloat(style.paddingLeft) +
          Number.parseFloat(style.borderLeftWidth);
        const end =
          box.right -
          Number.parseFloat(style.paddingRight) -
          Number.parseFloat(style.borderRightWidth);
        const found = new Map<number, { left: number; right: number }>();
        for (const item of host.querySelectorAll<HTMLElement>('[slot="navigation"]')) {
          const edge = item.getBoundingClientRect();
          if (edge.width === 0) continue;
          const key = Math.round(edge.top);
          const row = found.get(key) ?? { left: edge.left, right: edge.right };
          row.left = Math.min(row.left, edge.left);
          row.right = Math.max(row.right, edge.right);
          found.set(key, row);
        }
        return [...found.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, row]) => ({ before: row.left - start, after: end - row.right }));
      });
      expect(rows.length, "the navigation wraps").toBeGreaterThan(1);
      for (const [index, row] of rows.entries()) {
        expect(
          Math.abs(row.before - row.after),
          `row ${String(index)}: ${String(row.before)} before, ${String(row.after)} after`,
        ).toBeLessThanOrEqual(1.5);
      }
    });
  }
}
