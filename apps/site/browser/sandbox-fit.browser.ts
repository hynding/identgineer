import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./identity-demo-page";
import { ENGINES, misfitsOf, settled } from "./misfits";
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
            // The page as a whole never scrolls sideways; with the text enlarged only what the
            // sandbox draws is swept for the rest, its words breaking where a line of a phone cannot
            // hold them at that size, as they must.
            const sideways = await sidewaysScroll(page);
            if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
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

// From the review of PR 124: with the browser's own text at 200% (which a root font size does not
// stand for, as media queries in rem ignore it) the page scrolled sideways at 320px, as a boolean's
// name longer than the panel's column (idg-button's accessibleExpanded) pushed past it. The page as
// a whole, the site's shell and footer with it, scrolls no further than the window in every design
// with every layout, a UX mode turning with them, in each engine a visitor may come with (an engine
// without calc-size() breaks the name by the window's width in rem, which the text's size moves).
for (const engine of ENGINES) {
  DESIGNS.forEach((design, designIndex) => {
    test(
      `the sandbox in ${design}${engine.name} does not scroll sideways at 320px with the browser's text at 200%, in every layout`,
      { tag: SANDBOX_FIT_TAG },
      async ({ page }) => {
        test.setTimeout(90_000);
        await page.setViewportSize({ width: 320, height: 900 });
        const problems: string[] = [];
        for (const [layoutIndex, layout] of LAYOUTS.entries()) {
          const ux = UX_MODES[(designIndex + layoutIndex) % UX_MODES.length] ?? "comfortable";
          await page.goto(
            `/sandbox/?idg-design=${design}&idg-layout=${layout}&idg-ux=${ux}#component=idg-button`,
          );
          await hydrated(page, "site-sandbox-page");
          await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
          await setBrowserTextSize(page, 200);
          if (engine.strip !== undefined) expect(await engine.strip(page)).toBeGreaterThan(0);
          await settled(page);
          const sideways = await sidewaysScroll(page);
          if (sideways > 0)
            problems.push(`${layout}/${ux}: scrolls ${String(sideways)}px sideways`);
          const { cut } = await misfitsOf(page, ".sandbox");
          for (const what of cut) problems.push(`${layout}/${ux}: ${what} cut`);
          for (const name of await brokenNamesThatFit(page)) {
            problems.push(`${layout}/${ux}: ${name}`);
          }
        }
        expect(problems).toEqual([]);
      },
    );
  });
}

/**
 * The names of the boolean properties drawn on more than one line though they fit whole in their
 * control's column: a name breaks inside itself only where it is wider than the column.
 */
function brokenNamesThatFit(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) throw new Error("no canvas");
    const broken: string[] = [];
    for (const control of document.querySelectorAll("idg-checkbox.sandbox-control")) {
      const label = control.shadowRoot?.querySelector('[part~="label"]');
      const name = control.textContent.trim();
      if (!label || name === "" || /\s/.test(name)) continue;
      const style = getComputedStyle(label);
      context.font = style.font;
      context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
      const shown = style.textTransform === "uppercase" ? name.toUpperCase() : name;
      const width = context.measureText(shown).width;
      const column = control.getBoundingClientRect().width;
      if (width > column - 1) continue;
      const range = document.createRange();
      range.selectNodeContents(control);
      const lines = new Set(
        [...range.getClientRects()]
          .filter((line) => line.width > 0)
          .map((line) => Math.round(line.top)),
      ).size;
      if (lines > 1) {
        broken.push(
          `"${name}" (${String(Math.round(width))}px in a ${String(Math.round(column))}px column) on ${String(lines)} lines`,
        );
      }
    }
    return broken;
  });
}
