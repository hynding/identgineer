import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import {
  askForCode,
  openDemo,
  setBrowserTextSize,
  signInWithAnotherDevice,
} from "./identity-demo-page";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, sidewaysScroll } from "./pages";
import { IDENTITY_DEMO_TAG } from "./parts";

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

// The identity demo at the smallest phone in common use, in the two states that fill it most: a
// code asked for (the mail, the hint, the log) and signed in with another device (the profile, its
// session list, the log), in every design with every layout, and in two UX modes of each pair, so
// each UX mode meets each design and each layout across the sweep. The second of the two has its
// text at twice its size, as a visitor who enlarges text has it. The general fit sweep takes the
// page, signed out, at four widths in every engine.
DESIGNS.forEach((design, designIndex) => {
  LAYOUTS.forEach((layout, layoutIndex) => {
    test(
      `the identity demo in ${design} with ${layout} fits two UX modes at 320px, the second with its text at 200%: no sideways scroll, nothing cut or spilled, no word broken, no controls over each other`,
      { tag: IDENTITY_DEMO_TAG },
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
          await openDemo(
            page,
            `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
          );
          const check = async (state: string) => {
            await settled(page);
            const where = `${theme}/${ux}/${scheme} ${state}${enlarged ? " with text at 200%" : ""}`;
            // With the text enlarged the site's own footer is wider than a phone in some looks, on
            // every page alike, so then only what the demo draws is held.
            if (!enlarged) {
              const sideways = await sidewaysScroll(page);
              if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
            }
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              enlarged ? ".demo" : undefined,
            );
            if (!enlarged)
              for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
            for (const what of cut) problems.push(`${where}: ${what} cut`);
            for (const what of spilled) problems.push(`${where}: ${what} spilled`);
            for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
          };
          if (enlarged) {
            await page.evaluate(() => {
              document.documentElement.style.fontSize = "200%";
            });
          }
          await askForCode(page, "demo@example.test");
          await check("with a code asked for");
          await signInWithAnotherDevice(page);
          await check("signed in");
        }
        expect(problems).toEqual([]);
      },
    );
  });
});

// The text at 200% as the browser's own setting makes it, which is how the repository defines it
// (the sweep above sets it on the root element, which a rule in `rem` follows but the browser's
// own size is not). At the two narrowest phone widths, in every layout with a design, a theme and
// a UX mode of its own: no word is broken inside itself where it could stand alone on a line. The
// page's sideways scroll is not held: the site's footer is wider than a phone at this size on
// every page alike, and on the main branch as well.
/**
 * The sections whose steps do not follow the rules for a narrow column as their width says: the
 * numbers are inside the text in a section narrower than 12rem, and outside it in a wider one.
 */
function narrowRuleMismatches(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const found: string[] = [];
    for (const steps of document.querySelectorAll<HTMLElement>(".demo-section .demo-steps")) {
      // The container's own width, inside its padding, is what its query reads.
      const section = steps.closest<HTMLElement>(".demo-section");
      if (section === null) continue;
      const style = getComputedStyle(section);
      const width =
        section.clientWidth -
        parseFloat(style.paddingInlineStart) -
        parseFloat(style.paddingInlineEnd);
      const inside = getComputedStyle(steps).listStylePosition === "inside";
      if (inside !== width < 12 * rem) {
        found.push(`steps ${inside ? "inside" : "outside"} in a section of ${String(width)}px`);
      }
    }
    return found;
  });
}

const WIDTHS = [320, 390] as const;
const LIBRARY_ELEMENTS =
  "idg-alert, idg-profile, idg-sign-in, idg-register, idg-password-reset, idg-user-menu";
// Every UX mode meets every layout, as a mode changes what a column holds (focus drops chrome,
// spacious adds room) and a layout changes how wide the column is: a sample that pairs them by a
// fixed step never met focus with bento. The design, theme and scheme turn with the pair.
LAYOUTS.forEach((layout, layoutIndex) => {
  UX_MODES.forEach((ux, uxIndex) => {
    const pair = layoutIndex * UX_MODES.length + uxIndex;
    for (const width of WIDTHS) {
      // The narrowest width is where every pair is held; the wider one takes half of them.
      if (width !== WIDTHS[0] && pair % 2 === 1) continue;
      test(
        `the identity demo in ${layout} with ${ux} at ${String(width)}px with the browser's text size at 200%: nothing cut or spilled, no word broken, no controls over each other`,
        { tag: IDENTITY_DEMO_TAG },
        async ({ page }) => {
          test.setTimeout(90_000);
          const design = DESIGNS[pair % DESIGNS.length] ?? "classic";
          const theme = THEMES[(pair * 3) % THEMES.length] ?? "aurora";
          const scheme = pair % 3 === 0 ? "dark" : "light";
          await page.setViewportSize({ width, height: 900 });
          await openDemo(
            page,
            `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
          );
          await setBrowserTextSize(page, 200);
          const problems: string[] = [];
          const check = async (state: string) => {
            await settled(page);
            const where = `${design}/${theme}/${ux}/${scheme} ${state}`;
            // The words inside the library's own elements (a form's error, the profile's headings
            // and buttons) are the components' reflow suite's (packages/components/browser), where
            // their text size is theirs to meet. What the demo draws around them is held here.
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              ".demo",
              LIBRARY_ELEMENTS,
            );
            for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
            for (const what of cut) problems.push(`${where}: ${what} cut`);
            for (const what of spilled) problems.push(`${where}: ${what} spilled`);
            for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
            // The rules for a narrow column are in force in every section narrower than 12rem
            // (the steps' numbers go inside their text), and in no other.
            for (const mismatch of await narrowRuleMismatches(page))
              problems.push(`${where}: ${mismatch}`);
          };
          await askForCode(page, "demo@example.test");
          await check("with a code asked for");
          await signInWithAnotherDevice(page);
          await check("signed in");
          expect(problems).toEqual([]);
        },
      );
    }
  });
});

// The narrowest column the demo has: the bento layout with the focus mode, at the smallest phone,
// with the browser's text at 200%, in every design, and with a classic scrollbar taking 15px of it,
// as most desktops show one. What a design spends on spacing is what the column loses, and a sweep
// that gives each pair one design can miss the one that breaks a word.
const BENTO_FOCUS_WIDTHS = [
  [320, "320px"],
  [305, "320px less a classic scrollbar"],
] as const;
DESIGNS.forEach((design) => {
  for (const [width, named] of BENTO_FOCUS_WIDTHS)
    test(
      `the identity demo in ${design}, in bento with focus at ${named} with the browser's text size at 200%: no word broken, nothing cut or spilled`,
      { tag: IDENTITY_DEMO_TAG },
      async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await openDemo(
          page,
          `?idg-design=${design}&idg-theme=aurora&idg-layout=bento&idg-ux=focus&idg-scheme=light`,
        );
        await setBrowserTextSize(page, 200);
        await settled(page);
        // The numbers of the steps are inside their text here, so that no indent narrows it.
        await expect(page.locator(".demo-steps")).toHaveCSS("list-style-position", "inside");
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
});

// The rules for a column too narrow for the text apply only where the text is enlarged. A UX mode
// enlarges the text of the page, so a threshold in `em` met them at 100% too: this holds, for every
// layout with every UX mode at 320px and the browser's own text size, that the steps keep their
// numbers outside, as the rule for a narrow column puts them inside.
DESIGNS.forEach((design) => {
  test(
    `the identity demo in ${design} at 320px with the text at 100%: the rules for a narrow column are not in force in any layout or UX mode`,
    { tag: IDENTITY_DEMO_TAG },
    async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width: 320, height: 900 });
      const narrow: string[] = [];
      for (const layout of LAYOUTS) {
        for (const ux of UX_MODES) {
          await openDemo(
            page,
            `?idg-design=${design}&idg-theme=aurora&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=light`,
          );
          const forced = await page.evaluate(() => {
            const steps = document.querySelector(".demo-steps");
            const heading = document.querySelector(".demo .demo-section h2");
            if (!steps || !heading?.parentElement) return "missing";
            if (getComputedStyle(steps).listStylePosition !== "outside") return "narrow";
            // A heading has the size of the type scale and the UX mode, until its column is too narrow for it.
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
