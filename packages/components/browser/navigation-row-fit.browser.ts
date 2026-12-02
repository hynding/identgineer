import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";

/*
 * Items that exactly fill the room a navigation's row has, once the space it puts around them is
 * taken (the gap between flex items; the half gap at both ends of each inline item), stay on one
 * row whatever font the page has. A font that is a little wider than the one the fixture was drawn
 * with must not tip a navigation that fits into a second line, and room the navigation has must not
 * be spent on more space than it names.
 *
 * A label wider than its share would break inside itself (it does, in every wrapping layout), and a
 * box of two lines sits on a different baseline from one of one; the items keep to one line here,
 * so that what is compared is the row they are on.
 */
for (const layout of ["top-bar", "bento", "magazine", "centered"]) {
  test(`${layout}: navigation items that fill the row exactly share it`, async ({ page }) => {
    await openShell(page, { width: 1400, height: 900, layout });
    await frames(page, 2);
    const sameRow = await page.locator("#shell").evaluate((host) => {
      const navigation = host.shadowRoot?.querySelector<HTMLElement>(".navigation");
      const items = [...host.querySelectorAll<HTMLElement>('[slot="navigation"]')];
      if (!navigation || items.length < 2) throw new Error("missing");
      const style = getComputedStyle(navigation);
      const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
      const around = style.display.includes("flex")
        ? (Number.parseFloat(style.columnGap) || 0) * (items.length - 1)
        : items.reduce((sum, item) => {
            const own = getComputedStyle(item);
            return sum + Number.parseFloat(own.marginLeft) + Number.parseFloat(own.marginRight);
          }, 0);
      const room = navigation.clientWidth - padding - around;
      for (const item of items) {
        item.style.boxSizing = "border-box";
        item.style.flex = "none";
        item.style.whiteSpace = "nowrap";
        item.style.inlineSize = `${String(Math.floor((room / items.length) * 100) / 100 - 0.05)}px`;
        item.style.paddingInline = "0";
      }
      const tops = items.map((item) => Math.round(item.getBoundingClientRect().top));
      return tops.every((top) => top === tops[0]);
    });
    expect(sameRow, "the items are on one row").toBe(true);
  });
}
