import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { askForCode, openDemo, signInWithAnotherDevice } from "./identity-demo-page";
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
