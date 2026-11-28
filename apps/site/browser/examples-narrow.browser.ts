import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { inspectExample } from "./examples";
import { ENGINES, misfitsOf, settled } from "./misfits";
import { COMPONENT_ROUTES, LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { examplesTag } from "./parts";

const STAGE = "figure.example-component .example-stage";
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** The smallest phone in common use and a common one. */
const NARROW_WIDTHS = [320, 390] as const;

/**
 * The modes swept at each width: all eight at the narrowest, where a component has least room and
 * the modes that enlarge or space out the controls leave it least, and the default, the two
 * extremes of size and the one that adds a hint at the width above.
 */
const MODES_AT: Readonly<Record<number, readonly string[]>> = {
  320: UX_MODES,
  390: ["comfortable", "compact", "spacious", "focus"],
};

// A component in a narrow box is the component's own to keep readable. Every example of the
// library is taken through every layout, with each UX mode, in the narrowest windows, in each
// engine a visitor may come with: no word of it may be broken across lines, nothing of it may be
// painted outside its stage or cut by the window, and the page may not scroll sideways. The root's
// attributes are turned in the page, the design and theme turning with them, since what the
// example holds is laid out by the tokens they set.
for (const engine of ENGINES) {
  for (const route of COMPONENT_ROUTES) {
    test(
      `${route.path}${engine.name} stays whole in its stage at 320 and 390px in every layout and UX mode`,
      { tag: examplesTag(engine.key) },
      async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 320, height: 900 });
        await page.goto(route.path);
        await hydrated(page, "site-content-page");
        if (engine.strip) {
          expect(await engine.strip(page), `${engine.name} taken out`).toBeGreaterThan(0);
        }
        const problems: string[] = [];
        let turn = 0;
        for (const width of NARROW_WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          for (const layout of LAYOUTS) {
            for (const ux of MODES_AT[width] ?? []) {
              turn += 1;
              const design = DESIGNS[turn % DESIGNS.length] ?? "flat";
              const theme = THEMES[turn % THEMES.length] ?? "aurora";
              const scheme = turn % 2 === 0 ? "light" : "dark";
              await page.evaluate(
                (look) => {
                  const root = document.documentElement;
                  for (const [name, value] of Object.entries(look)) {
                    root.setAttribute(`data-${name}`, value);
                  }
                },
                { layout, ux, design, theme, scheme },
              );
              await settled(page);
              const where = `${layout}/${ux}/${design}/${theme}/${scheme} at ${String(width)}px`;
              const sideways = await sidewaysScroll(page);
              if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
              const { brokenWords, cut, spilled } = await misfitsOf(page, STAGE);
              for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
              for (const what of cut) problems.push(`${where}: ${what} cut`);
              for (const what of spilled) problems.push(`${where}: ${what} spilled`);
              const { escaping } = await inspectExample(page);
              for (const what of escaping) problems.push(`${where}: ${what}`);
            }
          }
        }
        expect(problems).toEqual([]);
      },
    );
  }
}
