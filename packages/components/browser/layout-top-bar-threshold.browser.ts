import { UX_MODES } from "./axes";
import { expect, test } from "./fixtures";
import { frames, openShell, partTop, regions } from "./layout-shell-page";

// The top bar's shell is the same in every UX mode from 72rem: the header sticks to the top of the
// window and the aside stands beside the content. Only how the navigation fits the bar changes with
// the type: a navigation that fits is a row in the bar, so a bar of three links needs no menu button
// from 72rem in any mode.
const WIDTHS = [1152, 1280, 1366] as const;

for (const ux of UX_MODES) {
  test.describe(`the top bar in the ${ux} mode`, () => {
    for (const width of WIDTHS) {
      test(`at ${String(width)}px the header sticks and the aside is beside the content`, async ({
        page,
      }) => {
        await openShell(page, { width, height: 700, layout: "top-bar", ux });
        const before = await regions(page);
        expect(before.aside.shown, "the aside is drawn").toBe(true);
        expect(before.aside.x, "the aside is beside the content").toBeGreaterThanOrEqual(
          before.main.right - 1,
        );
        expect(before.aside.y, "the aside starts beside the content").toBeLessThan(
          before.main.bottom,
        );
        await page.evaluate(() => {
          window.scrollTo(0, 400);
        });
        await frames(page, 3);
        expect(
          Math.abs(await partTop(page, "header")),
          "the header stays at the top",
        ).toBeLessThanOrEqual(1);
      });

      test(`at ${String(width)}px a navigation of three links is a row in the bar, with no menu button`, async ({
        page,
      }) => {
        await openShell(page, { width, layout: "top-bar", ux });
        await page.evaluate(() => {
          const links = document.querySelectorAll('#shell > [slot="navigation"]');
          links.forEach((link, index) => {
            if (index >= 3) link.remove();
          });
        });
        await frames(page, 3);
        const state = await page.locator("#shell").evaluate((host) => {
          const root = host.shadowRoot;
          const toggle = root?.querySelector<HTMLElement>('[part="toggle"]');
          const navigation = root?.querySelector<HTMLElement>('[part="navigation"]');
          if (!toggle || !navigation) throw new Error("missing");
          return {
            toggleShown: toggle.checkVisibility(),
            scrolls: navigation.scrollWidth - navigation.clientWidth,
          };
        });
        expect(state.toggleShown, "no menu button").toBe(false);
        expect(state.scrolls, "every link is in the bar").toBeLessThanOrEqual(0);
      });
    }
  });
}
