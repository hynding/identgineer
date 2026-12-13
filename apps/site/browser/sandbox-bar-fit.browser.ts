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
            }
          }
        }
        expect(met).toBe(WIDTHS.length * LAYOUTS.length * UX_MODES.length);
        expect(problems).toEqual([]);
      },
    );
  }
}
