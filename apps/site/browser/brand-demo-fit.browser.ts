import { REGISTRY } from "@identgineer/variations";
import { arrived, choose, openDemo, openDemoFirstState } from "./brand-demo-page";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./identity-demo-page";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, sidewaysScroll } from "./pages";
import { BRAND_DEMO_TAG } from "./parts";

const TAG = { tag: BRAND_DEMO_TAG };
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/**
 * The library's own elements, whose insides are the components' reflow suite's
 * (packages/components/browser), where their text size is theirs to meet. What the demo draws
 * around them is held here.
 */
const LIBRARY_ELEMENTS =
  "idg-brand-editor, idg-brand-swatches, idg-brand-export, idg-brand-logo, idg-card, idg-alert, idg-field, idg-progress, idg-stat, idg-button, idg-badge";

/** The page as a visitor finds it, and with the editor asked for: the editor is where much of the page's text is. */
const STATES = [
  { name: "", opened: true, open: openDemo },
  { name: ", before the editor is asked for", opened: false, open: openDemoFirstState },
] as const;

for (const state of STATES) {
  // The demo at the smallest phone in common use, in every layout, and in every design of the site
  // in turn, with the preview's own design, layout, UX mode and scheme changing too, at the text's
  // size and at twice it, as the browser's own setting makes it (the way this repository defines
  // 200%): no sideways scroll at 100%, nothing cut or spilled, no word broken, no controls over each other.
  LAYOUTS.forEach((layout, layoutIndex) => {
    test(
      `the brand demo in ${layout} fits at 320px in every design, with the text at 100% and at 200%: nothing cut or spilled, no word broken, no controls over each other${state.name}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(240_000);
        const problems: string[] = [];
        for (const [designIndex, design] of DESIGNS.entries()) {
          for (const enlarged of [false, true]) {
            const turn = layoutIndex + designIndex + (enlarged ? 3 : 0);
            const ux = UX_MODES[turn % UX_MODES.length] ?? "comfortable";
            const theme = THEMES[turn % THEMES.length] ?? "aurora";
            const scheme = turn % 2 === 0 ? "light" : "dark";
            await page.setViewportSize({ width: 320, height: 900 });
            await state.open(
              page,
              `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
            );
            if (enlarged) await setBrowserTextSize(page, 200);
            // The preview's own look turns as well, so each of its designs, layouts and UX modes is met.
            await choose(
              page,
              "Design of the preview",
              DESIGNS[(turn + 2) % DESIGNS.length] ?? design,
            );
            await choose(
              page,
              "Layout of the preview",
              LAYOUTS[(turn + 5) % LAYOUTS.length] ?? layout,
            );
            await choose(
              page,
              "UX mode of the preview",
              UX_MODES[(turn + 1) % UX_MODES.length] ?? ux,
            );
            await choose(page, "Colour scheme of the preview", turn % 3 === 0 ? "dark" : "light");
            await arrived(page);
            await settled(page);
            const where = `${design}/${theme}/${ux}/${scheme}${enlarged ? " with text at 200%" : ""}`;
            if (!enlarged) {
              const sideways = await sidewaysScroll(page);
              if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
            }
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              ".demo",
              LIBRARY_ELEMENTS,
            );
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

  // The whole product of the site's designs, layouts and UX modes at the smallest phone, at the
  // text's size and at twice it. A page is loaded once for each text size and the root's attributes
  // turn through the layouts and UX modes of one design, which is the state the site's own controls
  // leave (the first test above loads a page for each of the turns it makes, and rotates what it does
  // not cover), so that every one of the 512 states is met within the time a suite can give.
  DESIGNS.forEach((design) => {
    test(
      `the brand demo in ${design} fits at 320px in every layout and UX mode, with the text at 100% and at 200%: nothing cut or spilled, no word broken, no controls over each other${state.name}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(300_000);
        await page.setViewportSize({ width: 320, height: 900 });
        const problems: string[] = [];
        let met = 0;
        for (const enlarged of [false, true]) {
          await state.open(page, `?idg-design=${design}`);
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
              const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
                page,
                ".demo",
                LIBRARY_ELEMENTS,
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
  });

  // The rules for a column too narrow for the text apply only where the text is enlarged. A UX mode
  // enlarges the text of the page, so a threshold in `em` met them at 100% too: this holds, for every
  // layout with every UX mode at 320px and the browser's own text size, that the steps keep their
  // numbers outside, as the rule for a narrow column puts them inside.
  DESIGNS.forEach((design) => {
    test(
      `the brand demo in ${design} at 320px with the text at 100%: the rules for a narrow column are not in force in any layout or UX mode${state.name}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(240_000);
        await page.setViewportSize({ width: 320, height: 900 });
        const narrow: string[] = [];
        for (const layout of LAYOUTS) {
          for (const ux of UX_MODES) {
            await state.open(
              page,
              `?idg-design=${design}&idg-theme=aurora&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=light`,
            );
            const forced = await page.evaluate(() => {
              const steps = document.querySelector(".demo-steps");
              const heading = document.querySelector(".demo .demo-section h2");
              if (!steps || !heading?.parentElement) return "missing";
              if (getComputedStyle(steps).listStylePosition !== "outside") return "narrow";
              const size = (element: Element) =>
                Number.parseFloat(getComputedStyle(element).fontSize);
              const uncapped = document.createElement("span");
              uncapped.style.fontSize =
                "calc(var(--idg-font-size-step-3) * var(--idg-ux-type-scale))";
              heading.parentElement.append(uncapped);
              const scaled = size(uncapped);
              uncapped.remove();
              return size(heading) === scaled
                ? ""
                : `narrow heading ${String(size(heading))} of ${String(scaled)}`;
            });
            if (forced !== "") narrow.push(`${layout}/${ux}: ${forced}`);
          }
        }
        expect(narrow).toEqual([]);
      },
    );
  });

  // The preview region has a look of its own, and the page's narrowest column (bento) at the smallest
  // phone is where its widest designs and its biggest UX modes are tried: every design of the region
  // with every UX mode, a layout and a scheme turning with the pair, in one open page, at the text's
  // size and at twice it. What a design spends on spacing, and a UX mode on the size of text, is what
  // the region's buttons and its card are left.
  for (const enlarged of [false, true]) {
    test(
      `the preview region in every design and UX mode fits the page's narrowest column at 320px with the text at ${enlarged ? "200" : "100"}%: nothing cut or spilled, no controls over each other${state.name}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(240_000);
        await page.setViewportSize({ width: 320, height: 900 });
        await state.open(
          page,
          "?idg-design=pixel&idg-theme=aurora&idg-layout=bento&idg-ux=comfortable&idg-scheme=light",
        );
        if (enlarged) await setBrowserTextSize(page, 200);
        const problems: string[] = [];
        for (const [designIndex, design] of DESIGNS.entries()) {
          for (const [uxIndex, ux] of UX_MODES.entries()) {
            const turn = designIndex + uxIndex;
            await choose(page, "Design of the preview", design);
            await choose(page, "UX mode of the preview", ux);
            await choose(
              page,
              "Layout of the preview",
              LAYOUTS[turn % LAYOUTS.length] ?? "top-bar",
            );
            await choose(page, "Colour scheme of the preview", turn % 2 === 0 ? "light" : "dark");
            await arrived(page);
            await settled(page);
            const { cut, spilled, overlapping } = await misfitsOf(
              page,
              ".brand-region",
              LIBRARY_ELEMENTS,
            );
            const where = `${design}/${ux}`;
            for (const what of cut) problems.push(`${where}: ${what} cut`);
            for (const what of spilled) problems.push(`${where}: ${what} spilled`);
            for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
          }
        }
        expect(problems).toEqual([]);
      },
    );
  }
}
