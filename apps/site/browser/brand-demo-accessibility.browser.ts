import AxeBuilder from "@axe-core/playwright";
import { REGISTRY } from "@identgineer/variations";
import { expectNoAxeViolations } from "./accessibility";
import { arrived, choose, openDemo, region, saveWithPrimary } from "./brand-demo-page";
import { expect, test } from "./fixtures";
import { LAYOUTS } from "./pages";
import { BRAND_DEMO_TAG } from "./parts";

const TAG = { tag: BRAND_DEMO_TAG };
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

// The page in each layout, in a light and a dark scheme of the site, with the example kit and with a
// kit saved: the editor, its guidelines, the swatches, the export and the preview region.
LAYOUTS.forEach((layout, layoutIndex) => {
  test(
    `the brand demo with ${layout} passes axe in light and dark, with the example kit and with a saved kit`,
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      for (const [schemeIndex, scheme] of (["light", "dark"] as const).entries()) {
        const turn = layoutIndex + schemeIndex;
        const design = DESIGNS[turn % DESIGNS.length] ?? "flat";
        const theme = THEMES[(turn + 3) % THEMES.length] ?? "aurora";
        const ux = UX_MODES[(turn + 5) % UX_MODES.length] ?? "comfortable";
        await openDemo(
          page,
          `?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
        );
        await expectNoAxeViolations(page);
        await saveWithPrimary(page, schemeIndex === 0 ? "#fefefe" : "#101010");
        await expectNoAxeViolations(page);
      }
    },
  );
});

// The preview region alone, in every design of its own and in both of its schemes, wearing the
// example kit and kits whose colours the generator must move furthest.
for (const design of DESIGNS) {
  test(
    `the preview region in the ${design} design passes axe in both schemes, wearing the example kit and extreme kits`,
    TAG,
    async ({ page }) => {
      test.setTimeout(120_000);
      await openDemo(page);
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
      for (const primary of ["#ffff00", "#000000", "#808080"]) {
        await saveWithPrimary(page, primary);
        for (const scheme of ["light", "dark"] as const) {
          await choose(page, "Colour scheme of the preview", scheme);
          await inRegion();
        }
      }
    },
  );
}
