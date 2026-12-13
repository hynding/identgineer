import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, sidewaysScroll } from "./pages";
import { TRACKING_DEMO_TAG } from "./parts";
import { click, consentButton, openDemo, press, visitEverything } from "./tracking-demo-page";
import { setBrowserTextSize } from "./identity-demo-page";

const TAG = { tag: TRACKING_DEMO_TAG };

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** The library's own elements the page draws: their words are the components' reflow suite's. */
const LIBRARY_ELEMENTS =
  "idg-consent-banner, idg-consent-preferences, idg-stat, idg-event-table, idg-card, idg-button";

/** The look in the query: the clock runs, since measuring waits for animation frames. */
function look(design: string, theme: string, layout: string, ux: string, scheme: string) {
  return {
    frozen: false,
    query: `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
  };
}

// The demo at the smallest phone in common use, after a visit that fills every list, in every
// design with every layout, and in two UX modes of each pair, so each UX mode meets each design and
// each layout across the sweep. The second of the two has its text at twice its size on the root
// element, as the other demo's sweep does. The general fit sweep takes the page before a visit.
DESIGNS.forEach((design, designIndex) => {
  LAYOUTS.forEach((layout, layoutIndex) => {
    test(
      `the tracking demo in ${design} with ${layout} fits two UX modes at 320px, the second with its text at 200%: no sideways scroll, nothing cut or spilled, no word broken, no controls over each other`,
      TAG,
      async ({ page }) => {
        test.setTimeout(90_000);
        const problems: string[] = [];
        const first = (designIndex + layoutIndex) % UX_MODES.length;
        for (const [round, uxIndex] of [first, (first + 4) % UX_MODES.length].entries()) {
          const ux = UX_MODES[uxIndex] ?? "comfortable";
          const turn = designIndex + layoutIndex + uxIndex;
          const theme = THEMES[turn % THEMES.length] ?? "aurora";
          const scheme = turn % 2 === 0 ? "light" : "dark";
          const enlarged = round === 1;
          await page.setViewportSize({ width: 320, height: 900 });
          await openDemo(page, look(design, theme, layout, ux, scheme));
          if (enlarged) {
            await page.evaluate(() => {
              document.documentElement.style.fontSize = "200%";
            });
          }
          await visitEverything(page);
          await settled(page);
          const where = `${theme}/${ux}/${scheme}${enlarged ? " with text at 200%" : ""}`;
          // With the text enlarged the site's own footer is wider than a phone in some looks, on
          // every page alike, so then only what the demo draws is held.
          if (!enlarged) {
            const sideways = await sidewaysScroll(page);
            if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
          }
          // The event table breaks a long word of an event where it has to, in its cell.
          const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
            page,
            enlarged ? ".demo" : undefined,
            "idg-event-table",
          );
          if (!enlarged)
            for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
          for (const what of cut) problems.push(`${where}: ${what} cut`);
          for (const what of spilled) problems.push(`${where}: ${what} spilled`);
          for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
        }
        expect(problems).toEqual([]);
      },
    );
  });
});

// The text at 200% as the browser's own setting makes it, which is how the repository defines it:
// at the two narrowest phone widths, in every layout with every UX mode (a mode changes what a
// column holds and a layout how wide it is), with a design, a theme and a scheme that turn with the
// pair. The page's sideways scroll is not held: the site's footer is wider than a phone at this
// size on every page alike.
const WIDTHS = [320, 390] as const;
LAYOUTS.forEach((layout, layoutIndex) => {
  UX_MODES.forEach((ux, uxIndex) => {
    const pair = layoutIndex * UX_MODES.length + uxIndex;
    for (const width of WIDTHS) {
      // The narrowest width is where every pair is held; the wider one takes half of them.
      if (width !== WIDTHS[0] && pair % 2 === 1) continue;
      test(
        `the tracking demo in ${layout} with ${ux} at ${String(width)}px with the browser's text size at 200%: nothing cut or spilled, no word broken, no controls over each other`,
        TAG,
        async ({ page }) => {
          test.setTimeout(90_000);
          const design = DESIGNS[pair % DESIGNS.length] ?? "classic";
          const theme = THEMES[(pair * 3) % THEMES.length] ?? "aurora";
          const scheme = pair % 3 === 0 ? "dark" : "light";
          await page.setViewportSize({ width, height: 900 });
          await openDemo(page, look(design, theme, layout, ux, scheme));
          await setBrowserTextSize(page, 200);
          await visitEverything(page);
          await settled(page);
          const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
            page,
            ".demo",
            LIBRARY_ELEMENTS,
          );
          expect({ brokenWords, cut, spilled, overlapping }).toEqual({
            brokenWords: [],
            cut: [],
            spilled: [],
            overlapping: [],
          });
        },
      );
    }
  });
});

// The rules for a column too narrow for the text apply only where the text is enlarged. A UX mode
// enlarges the text of the page, so a threshold in `em` met them at 100% too: this holds, for every
// layout with every UX mode at 320px and the browser's own text size, that the steps keep their
// numbers outside, as the rule for a narrow column puts them inside.
DESIGNS.forEach((design) => {
  test(
    `the tracking demo in ${design} at 320px with the text at 100%: the rules for a narrow column are not in force in any layout or UX mode`,
    TAG,
    async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width: 320, height: 900 });
      const narrow: string[] = [];
      for (const layout of LAYOUTS) {
        for (const ux of UX_MODES) {
          await openDemo(page, look(design, "aurora", layout, ux, "light"));
          await click(page, consentButton(page, "Accept demo analytics"));
          await click(page, press(page, "Events", "Start checkout"));
          const forced = await page.evaluate(() => {
            const px = (element: Element, property: string) =>
              Number.parseFloat(getComputedStyle(element).getPropertyValue(property));
            const steps = document.querySelector(".demo-steps");
            const step = document.querySelector(".demo-steps li");
            const limit = document.querySelector(".demo-limits li");
            const name = document.querySelector(".tracking-event code");
            const heading = document.querySelector(".demo .demo-section h2");
            if (!steps || !step || !limit || !name?.parentElement || !heading?.parentElement) {
              return "missing";
            }
            const problems: string[] = [];
            if (getComputedStyle(steps).listStylePosition !== "outside")
              problems.push("narrow steps");
            // A step and a note keep the size of their list, and a step has no rule at its start.
            if (px(step, "font-size") !== px(steps, "font-size")) problems.push("narrow step size");
            if (px(step, "border-inline-start-width") !== 0) problems.push("narrow step rule");
            if (
              limit.parentElement &&
              px(limit, "font-size") !== px(limit.parentElement, "font-size")
            ) {
              problems.push("narrow note size");
            }
            // The size of a name in a list is that of its row, less a tenth, until a column is too narrow for it.
            const row = px(name.parentElement, "font-size");
            if (Math.abs(px(name, "font-size") - row * 0.9) >= 0.01) problems.push("narrow names");
            // A heading has the size of the type scale and the UX mode, until its column is too narrow for it.
            const uncapped = document.createElement("span");
            uncapped.style.fontSize =
              "calc(var(--idg-font-size-step-3) * var(--idg-ux-type-scale))";
            heading.parentElement.append(uncapped);
            const scaled = px(uncapped, "font-size");
            uncapped.remove();
            if (px(heading, "font-size") !== scaled) {
              problems.push(
                `narrow heading ${String(px(heading, "font-size"))} of ${String(scaled)}`,
              );
            }
            return problems.join(", ");
          });
          if (forced !== "") narrow.push(`${layout}/${ux}: ${forced}`);
        }
      }
      expect(narrow).toEqual([]);
    },
  );
});
