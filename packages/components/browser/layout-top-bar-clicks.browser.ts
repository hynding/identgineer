import { UX_MODES } from "./axes";
import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";
import { setLinkCount } from "./top-bar-navigation";

// Every link of the top bar's navigation can be clicked where it is drawn: nothing lies over it, and
// a click on it, wherever in the bar it stands, goes to its address.

for (const direction of ["ltr", "rtl"] as const) {
  for (const ux of UX_MODES) {
    test(`top-bar in ${ux}, reading ${direction}: a click on any link of the navigation goes to it`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      const problems: string[] = [];
      for (const width of [1152, 1440]) {
        await openShell(page, { width, height: 700, layout: "top-bar", ux, direction });
        await setLinkCount(page, 20);
        const hrefs = await page
          .locator('#shell > [slot="navigation"]')
          .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
        for (const [index, href] of hrefs.entries()) {
          await page.evaluate(() => {
            history.replaceState(null, "", location.pathname);
            window.scrollTo(0, 0);
          });
          await frames(page, 1);
          const link = page.locator('#shell > [slot="navigation"]').nth(index);
          const box = await link.boundingBox();
          if (!box) {
            problems.push(`${href} at ${String(width)}px has no box`);
            continue;
          }
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          const topmost = await page.evaluate(
            ([pointX, pointY]) =>
              document.elementFromPoint(pointX ?? 0, pointY ?? 0)?.getAttribute("href"),
            [x, y],
          );
          if (topmost !== href)
            problems.push(`${href} at ${String(width)}px has something over it`);
          await page.mouse.click(x, y);
          const reached = await page.evaluate(() => location.hash);
          if (reached !== href) {
            problems.push(`${href} at ${String(width)}px: a click went to "${reached}"`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  }
}
