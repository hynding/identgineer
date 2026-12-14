import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./identity-demo-page";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { SANDBOX_BAR_FIT_TAG } from "./parts";
import { openBar } from "./sandbox-compare-page";

// The look bar, opened, with the compare view off, in each design of the site at the widths between
// a phone's and a wide desktop's as well as at both ends, and within one load of the page at each,
// every layout and UX mode: its controls, the follow button and the compare switch among them, are
// all inside the window and their cells, nothing cut, spilled or over another, with no sideways
// scroll and no word broken at 100% text, and nothing cut, spilled or over another at 200% (the
// browser's own text size). A layout narrows the column the bar is in, so a width the window has
// at both ends can leave the bar's cells narrower in between.

const TAG = { tag: SANDBOX_BAR_FIT_TAG };

/**
 * The cells of the first bar whose content is wider than the cell: a control too wide for its
 * column overflows into the gap or the next column without reaching the window or a box drawn
 * around it, which the walk of misfits alone does not see.
 */
const overflowingCells = (page: Page) =>
  page.evaluate(() =>
    [...(document.querySelector(".sandbox-bar > .sandbox-bar-controls")?.children ?? [])].flatMap(
      (cell, index) =>
        cell.scrollWidth > cell.clientWidth
          ? [
              `cell ${String(index + 1)} holds ${String(cell.scrollWidth)}px in ${String(cell.clientWidth)}px`,
            ]
          : [],
    ),
  );

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);
const WIDTHS = [320, 480, 768, 1024, 1280, 1440, 1920] as const;

for (const design of DESIGNS) {
  for (const enlarged of [false, true]) {
    test(
      `the look bar in ${design} fits from 320 to 1920px in every layout and UX mode, with the text at ${enlarged ? "200%" : "100%"}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(420_000);
        const problems: string[] = [];
        let met = 0;
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`/sandbox/?idg-design=${design}#v=1&component=idg-input`);
          await hydrated(page, "site-sandbox-page");
          await expect(page.locator(".sandbox-stage.is-shown")).toHaveCount(1);
          if (enlarged) await setBrowserTextSize(page, 200);
          await openBar(page, ".sandbox-bar");
          await expect(page.locator(".sandbox-compare-toggle")).toBeVisible();
          for (const layout of LAYOUTS) {
            for (const ux of UX_MODES) {
              await page.evaluate(
                ([chosenLayout, chosenUx]) => {
                  const root = document.documentElement;
                  root.setAttribute("data-layout", chosenLayout ?? "");
                  root.setAttribute("data-ux", chosenUx ?? "");
                },
                [layout, ux],
              );
              await settled(page);
              met += 1;
              const where = `${String(width)}px ${layout}/${ux}`;
              if (!enlarged) {
                const sideways = await sidewaysScroll(page);
                if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
              }
              const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
                page,
                ".sandbox-bar",
              );
              if (!enlarged) {
                for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
              }
              for (const what of cut) problems.push(`${where}: ${what} cut`);
              for (const what of spilled) problems.push(`${where}: ${what} spilled`);
              for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
              for (const cell of await overflowingCells(page)) problems.push(`${where}: ${cell}`);
            }
          }
        }
        expect(met).toBe(WIDTHS.length * LAYOUTS.length * UX_MODES.length);
        expect(problems).toEqual([]);
      },
    );
  }
}

// The bar's four columns, against the sandbox's column itself rather than a window: from a column of
// 40rem the bar has four, and under it fewer. Four fit, each control in its cell, from 37.4rem in
// the widest design (Brutalist's focus mode, its capitals, measured without the site's fonts; 36.4rem
// at 200% text; 32.4rem or less in every other design), so 40rem leaves 2.6rem. Each side of 40rem
// is held, and so is a column under the narrowest that four fit, where four columns would spill.
const COLUMNS_AT = [
  { rem: 37.25, four: false },
  { rem: 39.75, four: false },
  { rem: 40.25, four: true },
] as const;

for (const design of DESIGNS) {
  for (const enlarged of [false, true]) {
    test(
      `the look bar in ${design} has four columns from a sandbox column of 40rem, each control in its cell, in every UX mode, with the text at ${enlarged ? "200%" : "100%"}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(120_000);
        // The window is 64rem or more, as the four columns need, at either text size.
        await page.setViewportSize({ width: enlarged ? 2200 : 1440, height: 900 });
        await page.goto(`/sandbox/?idg-design=${design}#v=1&component=idg-input`);
        await hydrated(page, "site-sandbox-page");
        await expect(page.locator(".sandbox-stage.is-shown")).toHaveCount(1);
        if (enlarged) await setBrowserTextSize(page, 200);
        await openBar(page, ".sandbox-bar");
        const problems: string[] = [];
        for (const ux of UX_MODES) {
          for (const { rem, four } of COLUMNS_AT) {
            const columns = await page.evaluate(
              ([chosenUx, width]) => {
                document.documentElement.setAttribute("data-ux", chosenUx);
                const sandbox = document.querySelector<HTMLElement>(".sandbox");
                sandbox?.style.setProperty("inline-size", `${String(width)}rem`);
                sandbox?.style.setProperty("justify-self", "start");
                return new Promise<number>((resolve) => {
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => {
                      const controls = document.querySelector(
                        ".sandbox-bar > .sandbox-bar-controls",
                      );
                      resolve(
                        controls === null
                          ? 0
                          : getComputedStyle(controls).gridTemplateColumns.split(" ").length,
                      );
                    }),
                  );
                });
              },
              [ux, rem] as const,
            );
            await settled(page);
            const where = `${ux} at ${String(rem)}rem`;
            if ((columns === 4) !== four) problems.push(`${where}: ${String(columns)} columns`);
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              ".sandbox-bar",
            );
            if (!enlarged) {
              for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
            }
            for (const what of [...cut, ...spilled]) problems.push(`${where}: ${what}`);
            for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
            for (const cell of await overflowingCells(page)) problems.push(`${where}: ${cell}`);
          }
        }
        expect(problems).toEqual([]);
      },
    );
  }
}
