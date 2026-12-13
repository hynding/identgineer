import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { expectNoAxeViolations } from "./accessibility";
import { setBrowserTextSize } from "./identity-demo-page";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, sidewaysScroll } from "./pages";
import { SANDBOX_INSPECT_TAG } from "./parts";
import { box, openInspector } from "./sandbox-inspect-page";

const TAG = { tag: SANDBOX_INSPECT_TAG };
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/**
 * A name breaks after any of its hyphens, so at the text's own size none is broken inside a word:
 * only at twice the text, where a name's piece (`elevation-`) can be wider than the column some
 * layouts leave, may one break inside it. A value (a font stack, a shadow, a gradient), the look
 * in words and the headings may break where they must at both sizes: a heading at the focus mode's
 * size at twice the text is wider than the column some layouts leave.
 */
const BREAK_WHERE_THEY_MUST =
  ".inspect-value code, .inspect-written, .inspect-look, .inspect-group h3, h2";
const NAMES_TOO = ".inspect-row dt code";

// The inspector, open, at the smallest phone in common use, with the site's own design in turn and,
// within one load of the page at each text size, every layout and UX mode of the site: nothing cut or
// spilled, no page that scrolls sideways at 100%, no box of the inspector that scrolls sideways
// either. 200% is the browser's own text size (the way this repository defines it).
for (const design of DESIGNS) {
  test(
    `the token inspector in ${design} fits at 320px in every layout and UX mode, with the text at 100% and at 200%`,
    TAG,
    async ({ page }) => {
      test.setTimeout(300_000);
      await page.setViewportSize({ width: 320, height: 900 });
      const problems: string[] = [];
      let met = 0;
      for (const enlarged of [false, true]) {
        await openInspector(
          page,
          `/sandbox/?idg-design=${design}#v=1&component=idg-button&inspect=1`,
        );
        if (enlarged) await setBrowserTextSize(page, 200);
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
            const where = `${design}/${layout}/${ux}${enlarged ? " with text at 200%" : ""}`;
            if (!enlarged) {
              const sideways = await sidewaysScroll(page);
              if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
            }
            const inBox = await box(page).evaluate(
              (element) => element.scrollWidth - element.clientWidth,
            );
            if (inBox > 0) problems.push(`${where}: the box scrolls ${String(inBox)}px sideways`);
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              ".sandbox-inspect",
              enlarged ? `${NAMES_TOO}, ${BREAK_WHERE_THEY_MUST}` : BREAK_WHERE_THEY_MUST,
            );
            for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
            for (const what of cut) problems.push(`${where}: ${what} cut`);
            for (const what of spilled) problems.push(`${where}: ${what} spilled`);
            for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
          }
        }
      }
      expect(met).toBe(2 * LAYOUTS.length * UX_MODES.length);
      expect(problems).toEqual([]);
    },
  );
}

// The open inspector (with a card for a preview, whose frame has no unnamed button), in each layout of the site and in both schemes, has nothing axe finds wrong:
// the filter's label, the status regions, the box that the keyboard reaches, the copy buttons' names.
for (const layout of LAYOUTS) {
  for (const scheme of ["light", "dark"] as const) {
    test(
      `the open token inspector has no accessibility violations in ${layout}, ${scheme}`,
      TAG,
      async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await openInspector(
          page,
          `/sandbox/?idg-layout=${layout}&idg-scheme=${scheme}#v=1&component=idg-card&prop.heading=Title&slot=Text&inspect=1`,
        );
        await expectNoAxeViolations(page);
      },
    );
  }
}
