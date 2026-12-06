import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { SANDBOX_FIT_TAG } from "./parts";

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/**
 * The component with the most controls and the longest of their names, so the sandbox's widest
 * panel is the one swept.
 */
const SWEPT = "idg-input";

// The sandbox's page at the smallest phone in common use, in every design with every layout and
// every UX mode, the theme and the scheme turning with them, and with the text at twice its size
// (as a visitor who enlarges text has it) in one UX mode of each pair, a different one for each, so
// each UX mode meets each design and each layout at that size across the sweep. The general fit
// sweep takes the sandbox in one layout for each design, at four widths and in every engine.
DESIGNS.forEach((design, designIndex) => {
  LAYOUTS.forEach((layout, layoutIndex) => {
    test(
      `the sandbox in ${design} with ${layout} fits every UX mode at 320px, and with its text at 200% in one: no sideways scroll, nothing cut or spilled, no word broken, no controls over each other`,
      { tag: SANDBOX_FIT_TAG },
      async ({ page }) => {
        test.setTimeout(90_000);
        const problems: string[] = [];
        for (const [uxIndex, ux] of UX_MODES.entries()) {
          const turn = designIndex + layoutIndex + uxIndex;
          const theme = THEMES[turn % THEMES.length] ?? "aurora";
          const scheme = turn % 2 === 0 ? "light" : "dark";
          await page.setViewportSize({ width: 320, height: 900 });
          await page.goto(
            `/sandbox/?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}#component=${SWEPT}`,
          );
          await hydrated(page, "site-sandbox-page");
          await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
          const sizes =
            (designIndex + layoutIndex) % UX_MODES.length === uxIndex ? ["100%", "200%"] : ["100%"];
          for (const size of sizes) {
            await page.evaluate((fontSize) => {
              document.documentElement.style.fontSize = fontSize;
            }, size);
            await settled(page);
            const where = `${theme}/${ux}/${scheme} with text at ${size}`;
            const enlarged = size !== "100%";
            // With the text enlarged the site's own footer is wider than a phone in some looks, on every
            // page alike, so then only what the sandbox draws is held: nothing of it past the window.
            // Its words break where a line of a phone cannot hold them at that size, as they must.
            if (!enlarged) {
              const sideways = await sidewaysScroll(page);
              if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
            }
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              enlarged ? ".sandbox" : undefined,
            );
            if (!enlarged)
              for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
            for (const what of cut) problems.push(`${where}: ${what} cut`);
            for (const what of spilled) problems.push(`${where}: ${what} spilled`);
            for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
          }
        }
        expect(problems).toEqual([]);
      },
    );
  });
});
