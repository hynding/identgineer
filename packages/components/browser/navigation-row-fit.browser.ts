import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";

/*
 * Items that exactly fill the navigation's row, with the gap the navigation names between them,
 * stay on one row whatever font the page has. A font that is a little wider than the one the
 * fixture was drawn with must not tip a navigation that fits into a second line, which is what
 * margins that add to the gap at both ends of the row did.
 */
for (const layout of ["top-bar", "bento", "magazine", "centered"]) {
  test(`${layout}: navigation items that fill the row exactly share it`, async ({ page }) => {
    await openShell(page, { width: 1400, height: 900, layout });
    await frames(page, 2);
    const sameRow = await page.locator("#shell").evaluate((host) => {
      const navigation = host.shadowRoot?.querySelector<HTMLElement>(".navigation");
      const items = [...host.querySelectorAll<HTMLElement>('[slot="navigation"]')];
      if (!navigation || items.length < 2) throw new Error("missing");
      const gap = Number.parseFloat(getComputedStyle(navigation).columnGap) || 0;
      const style = getComputedStyle(navigation);
      const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
      const margins = Number.parseFloat(style.marginLeft) + Number.parseFloat(style.marginRight);
      // The row's own width with whatever margin it takes back, so a margin that widens it is no cheat.
      const room = navigation.clientWidth + margins - padding - gap * (items.length - 1);
      for (const item of items) {
        item.style.boxSizing = "border-box";
        item.style.flex = "none";
        item.style.inlineSize = `${String(Math.floor((room / items.length) * 100) / 100 - 0.05)}px`;
        item.style.paddingInline = "0";
      }
      const tops = items.map((item) => Math.round(item.getBoundingClientRect().top));
      return tops.every((top) => top === tops[0]);
    });
    expect(sameRow, "the items are on one row").toBe(true);
  });
}
