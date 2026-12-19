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
 * Names and values have places to break (a name after its hyphens, a value after its parentheses,
 * commas and slashes), so at the text's own size no word of the inspector is broken inside itself.
 * At twice the text a piece of a name (`elevation-`), a number of a value, a heading at the focus
 * mode's size and the look in words can each be wider than the column some layouts leave (Bento,
 * with the page's own padding, leaves under 11rem), where nothing can stand on a line whole, so
 * there these may break inside a word where they must.
 */
const BREAK_AT_TWICE_THE_TEXT =
  ".inspect-row dt code, .inspect-value code, .inspect-written, .inspect-look, .inspect-group h3, h2";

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
              enlarged ? BREAK_AT_TWICE_THE_TEXT : undefined,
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

// Where a word of the look in words or of a group's heading is wider than the column at twice the
// text, it breaks at a syllable with a hyphen, in the page's language, rather than at any letter.
test(
  "the token inspector hyphenates the look in words and its groups' headings where they must break",
  TAG,
  async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await openInspector(
      page,
      "/sandbox/?idg-layout=bento&idg-ux=focus#v=1&component=idg-button&inspect=1",
    );
    await setBrowserTextSize(page, 200);
    await settled(page);
    const texts = await box(page)
      .locator(".inspect-look, .inspect-group h3")
      .evaluateAll((elements) =>
        elements.map((element) => ({
          hyphens: getComputedStyle(element).hyphens,
          lang: element.closest("[lang]")?.getAttribute("lang") ?? "",
        })),
      );
    expect(texts.length).toBeGreaterThan(1);
    expect(new Set(texts.map((text) => JSON.stringify(text)))).toEqual(
      new Set([JSON.stringify({ hyphens: "auto", lang: "en" })]),
    );
  },
);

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
          `/sandbox/?idg-layout=${layout}&idg-scheme=${scheme}#v=1&component=idg-card&prop.heading=Title&slot=Text&preview.design=glass&inspect=1`,
        );
        // A row that says how a value is written is in view, where axe reads its contrast.
        await box(page)
          .locator(".inspect-written")
          .first()
          .evaluate((written) => {
            written.scrollIntoView({ block: "center" });
          });
        await expect(box(page).locator(".inspect-written").first()).toBeInViewport();
        await expectNoAxeViolations(page);
      },
    );
  }
}
