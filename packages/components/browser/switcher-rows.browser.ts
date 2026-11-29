import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";
import { withoutCalcSize } from "./without-calc-size";
import { withoutStyleQueries } from "./without-style-queries";

// A switcher wider than its threshold puts all its items in one row and narrower stacks them all:
// never a row of two and one left over. An engine without calc-size() keeps that contract, so no
// floor under an item may be wider than the item's own content.

const ENGINES = [
  { name: "with every feature", strip: undefined },
  { name: "without calc-size()", strip: withoutCalcSize },
  {
    name: "without calc-size() or container style queries",
    strip: async (page: Page) =>
      Math.min(await withoutCalcSize(page), await withoutStyleQueries(page)),
  },
] as const;

const CASES = [
  { box: 400, threshold: "xs", items: 3 },
  { box: 600, threshold: "s", items: 4 },
  { box: 700, threshold: "m", items: 4 },
  { box: 900, threshold: "l", items: 5 },
] as const;

for (const engine of ENGINES) {
  test(`a switcher above its threshold keeps its items in one row, ${engine.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await page.evaluate((cases) => {
      for (const [index, each] of cases.entries()) {
        const box = document.createElement("div");
        box.className = "switcher-case";
        box.style.inlineSize = `${String(each.box)}px`;
        const row = document.createElement("idg-switcher");
        row.setAttribute("threshold", each.threshold);
        for (let item = 0; item < each.items; item += 1) {
          const card = document.createElement("idg-card");
          card.textContent = `Item ${String(index)}${String(item)}`;
          row.append(card);
        }
        box.append(row);
        document.body.prepend(box);
      }
    }, CASES);
    await hydrated(page);
    if (engine.strip) expect(await engine.strip(page), "taken out").toBeGreaterThan(0);
    await settleFrames(page);
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll(".switcher-case")].reverse().map((box) => {
        const tops = [...box.querySelectorAll("idg-card")].map((card) =>
          Math.round(card.getBoundingClientRect().top),
        );
        return new Set(tops).size;
      }),
    );
    expect(rows).toEqual(CASES.map(() => 1));
  });
}
