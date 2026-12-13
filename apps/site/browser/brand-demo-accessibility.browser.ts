import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expectNoAxeViolations } from "./accessibility";
import {
  arrived,
  choose,
  coloursDisclosure,
  openDemo,
  openExport,
  savedSwatches,
  openDemoFirstState,
  region,
  saveWithPrimary,
} from "./brand-demo-page";
import { expect, test } from "./fixtures";
import { LAYOUTS } from "./pages";
import { BRAND_DEMO_TAG } from "./parts";

const TAG = { tag: BRAND_DEMO_TAG };
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/**
 * Axe on the whole page once every transition has arrived: a button the page's script has just
 * drawn moves from another look to its own, and its colours on the way are not what it shows.
 */
async function axeOnceArrived(page: Page): Promise<void> {
  await arrived(page);
  await expectNoAxeViolations(page);
}

/** The page as a visitor finds it, and with the editor asked for: the editor is where much of the page's text is. */
const STATES = [
  { name: "", opened: true, open: openDemo },
  { name: ", before the editor is asked for", opened: false, open: openDemoFirstState },
] as const;

for (const state of STATES) {
  // The page in each layout, in a light and a dark scheme of the site, with the example kit and with a
  // kit saved: the editor, its guidelines, the swatches, the export and the preview region.
  LAYOUTS.forEach((layout, layoutIndex) => {
    test(
      `the brand demo with ${layout} passes axe in light and dark, with the example kit and with a saved kit${state.name}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(90_000);
        for (const [schemeIndex, scheme] of (["light", "dark"] as const).entries()) {
          const turn = layoutIndex + schemeIndex;
          const design = DESIGNS[turn % DESIGNS.length] ?? "flat";
          const theme = THEMES[(turn + 3) % THEMES.length] ?? "aurora";
          const ux = UX_MODES[(turn + 5) % UX_MODES.length] ?? "comfortable";
          await state.open(
            page,
            `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
          );
          await axeOnceArrived(page);
          if (!state.opened) {
            // Without the editor the generator is loaded by what needs the theme: the export and the colours.
            await openExport(page);
            await coloursDisclosure(page).locator("summary").click();
            await expect(savedSwatches(page)).toBeVisible();
            await axeOnceArrived(page);
            continue;
          }
          await saveWithPrimary(page, schemeIndex === 0 ? "#fefefe" : "#101010");
          await axeOnceArrived(page);
        }
      },
    );
  });

  // The preview region alone, in every design of its own and in both of its schemes, wearing the
  // example kit and kits whose colours the generator must move furthest.
  for (const design of DESIGNS) {
    test(
      `the preview region in the ${design} design passes axe in both schemes, wearing the example kit and extreme kits${state.name}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(120_000);
        await state.open(page);
        await choose(page, "Design of the preview", design);
        const inRegion = async (): Promise<void> => {
          await expect(region(page)).toHaveAttribute("data-design", design);
          await arrived(page);
          const results = await new AxeBuilder({ page })
            .include(".brand-region")
            .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
            .analyze();
          expect(
            results.violations.map((violation) => ({
              rule: violation.id,
              targets: violation.nodes.map((node) => node.target.join(" ")),
            })),
          ).toEqual([]);
        };
        for (const scheme of ["light", "dark"] as const) {
          await choose(page, "Colour scheme of the preview", scheme);
          await inRegion();
        }
        for (const primary of state.opened ? ["#ffff00", "#000000", "#808080"] : []) {
          await saveWithPrimary(page, primary);
          for (const scheme of ["light", "dark"] as const) {
            await choose(page, "Colour scheme of the preview", scheme);
            await inRegion();
          }
        }
      },
    );
  }
}
