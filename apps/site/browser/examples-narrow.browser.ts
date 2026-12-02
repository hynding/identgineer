import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { inspectExample } from "./examples";
import { ENGINES, misfitsOf, settled } from "./misfits";
import { COMPONENT_ROUTES, LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { EXAMPLE_HALVES, examplesTag } from "./parts";

const STAGE = "figure.example-component .example-stage";
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** The smallest phone in common use and a common one. */
const NARROW_WIDTHS = [320, 390] as const;

// A component in a narrow box is the component's own to keep readable. Every example of the
// library is taken through every layout, with each UX mode, in the narrowest windows, in each
// engine a visitor may come with: no word of it may be broken across lines, nothing of it may be
// painted outside its stage or cut by the window, and the page may not scroll sideways. Every
// layout meets every UX mode at both widths with the page's own design, theme and scheme, and again
// with a design, a theme and a scheme that turn with each pair, since what the example holds is laid
// out by the tokens they set.
for (const engine of ENGINES) {
  for (const [index, route] of COMPONENT_ROUTES.entries()) {
    const half = EXAMPLE_HALVES[index % EXAMPLE_HALVES.length] ?? "a";
    test(
      `${route.path}${engine.name} stays whole in its stage at 320 and 390px in every layout and UX mode, with the page's own look and a turning one`,
      { tag: examplesTag(engine.key, half) },
      async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 320, height: 900 });
        await page.goto(route.path);
        await hydrated(page, "site-content-page");
        if (engine.strip) {
          expect(await engine.strip(page), `${engine.name} taken out`).toBeGreaterThan(0);
        }
        const problems: string[] = [];
        const initial = await page.evaluate(() => {
          const root = document.documentElement;
          return Object.fromEntries(
            ["design", "theme", "scheme"].map((name) => [name, root.getAttribute(`data-${name}`)]),
          );
        });
        let turn = 0;
        for (const width of NARROW_WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          for (const layout of LAYOUTS) {
            for (const ux of UX_MODES) {
              for (const rotated of [false, true]) {
                turn += 1;
                const look: Record<string, string | null> = rotated
                  ? {
                      design: DESIGNS[turn % DESIGNS.length] ?? "flat",
                      theme: THEMES[turn % THEMES.length] ?? "aurora",
                      scheme: turn % 2 === 0 ? "light" : "dark",
                    }
                  : initial;
                await page.evaluate(
                  (attributes: Record<string, string | null>) => {
                    const root = document.documentElement;
                    for (const [name, value] of Object.entries(attributes)) {
                      if (value === null) root.removeAttribute(`data-${name}`);
                      else root.setAttribute(`data-${name}`, value);
                    }
                  },
                  { ...look, layout, ux },
                );
                await settled(page);
                const where = `${layout}/${ux}/${rotated ? [look.design, look.theme, look.scheme].join("/") : "defaults"} at ${String(width)}px`;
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
        }
        expect(problems).toEqual([]);
      },
    );
  }
}
