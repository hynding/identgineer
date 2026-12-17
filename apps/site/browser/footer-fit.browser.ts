import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./identity-demo-page";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, hydrated, inDejaVu } from "./pages";

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

// Issue 97. The site's footer, which every page has, at the smallest phone in common use with the
// browser's text at 200%: nothing of it reaches past the window, in every design with every layout,
// a different UX mode for each pair so each meets each design and each layout. It runs in the face
// the machine has (Inter where it is installed, DejaVu where it is not, as on CI), and says which.
for (const [designIndex, design] of DESIGNS.entries()) {
  test(`the footer in ${design} fits 320px with the text at 200% in every layout`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 320, height: 900 });
    const problems: string[] = [];
    for (const [layoutIndex, layout] of LAYOUTS.entries()) {
      const ux = UX_MODES[(designIndex + layoutIndex) % UX_MODES.length] ?? "comfortable";
      await page.goto(`/docs/?idg-design=${design}&idg-layout=${layout}&idg-ux=${ux}`);
      await hydrated(page, "site-content-page");
      await setBrowserTextSize(page, 200);
      await settled(page);
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("32px");
      const where = `${layout}/${ux}${(await inDejaVu(page)) ? " in DejaVu" : ""}`;
      const past = await page.evaluate(() =>
        [...document.querySelectorAll(".site-footer, .site-footer *")]
          .filter((element) => element.getBoundingClientRect().right > window.innerWidth + 0.5)
          .map((element) => `${element.localName}.${element.className}`),
      );
      for (const what of past) problems.push(`${where}: ${what} past the window`);
      const { cut, spilled, overlapping } = await misfitsOf(page, ".site-footer");
      for (const what of [...cut, ...spilled, ...overlapping]) problems.push(`${where}: ${what}`);
    }
    expect(problems).toEqual([]);
  });
}
