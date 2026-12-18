import { expect, test } from "./fixtures";
import { misfitsOf, settled } from "./misfits";
import { hydrated } from "./pages";

// Issue 116. A link scrolled under the pinned top bar is behind it, out of sight, and not drawn
// over the bar's links: the sweep's check of controls over each other leaves the part of a control
// a pinned box covers out, and still finds two controls that do cover each other.
test.describe("the sweep's controls over each other", () => {
  const ADDRESS =
    "/sandbox/?idg-design=flat&idg-theme=terminal&idg-layout=top-bar&idg-ux=guided&idg-scheme=light#v=1&component=idg-input&preview.width=2560&preview.design=brutalist";

  test("counts no link scrolled under the pinned bar as over the bar's links", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.goto(ADDRESS);
    await hydrated(page, "site-sandbox-page");
    const problems: string[] = [];
    for (let y = 380; y <= 500; y += 5) {
      await page.evaluate((top) => {
        window.scrollTo(0, top);
      }, y);
      await settled(page);
      const { overlapping } = await misfitsOf(page);
      for (const pair of overlapping) problems.push(`at ${String(y)}px: ${pair}`);
    }
    expect(problems).toEqual([]);
  });

  test("still counts a link drawn over a link of the pinned bar", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.goto(ADDRESS);
    await hydrated(page, "site-sandbox-page");
    await page.evaluate(() => {
      window.scrollTo(0, 455);
      const home = document.querySelector('idg-layout > a[slot="navigation"]');
      const link = home?.cloneNode(true);
      if (!(home instanceof HTMLElement) || !(link instanceof HTMLElement))
        throw new Error("no link");
      link.removeAttribute("slot");
      link.textContent = "Over";
      const box = home.getBoundingClientRect();
      Object.assign(link.style, {
        position: "fixed",
        insetBlockStart: `${String(box.top)}px`,
        insetInlineStart: `${String(box.left)}px`,
        zIndex: "10",
      });
      document.body.append(link);
    });
    await settled(page);
    const { overlapping } = await misfitsOf(page);
    expect(overlapping.some((pair) => pair.includes('"Over"'))).toBe(true);
  });

  // With the page at its top nothing has been scrolled under the bar: a control of the page drawn
  // where the bar is covers the bar's own, and is counted.
  test("still counts a link of the page drawn under the pinned bar with the page at its top", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.goto(ADDRESS);
    await hydrated(page, "site-sandbox-page");
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      const home = document.querySelector('idg-layout > a[slot="navigation"]');
      const link = home?.cloneNode(true);
      if (!(home instanceof HTMLElement) || !(link instanceof HTMLElement))
        throw new Error("no link");
      link.removeAttribute("slot");
      link.textContent = "Under";
      const box = home.getBoundingClientRect();
      Object.assign(link.style, {
        position: "absolute",
        insetBlockStart: `${String(box.top)}px`,
        insetInlineStart: `${String(box.left)}px`,
      });
      document.body.append(link);
    });
    await settled(page);
    const { overlapping } = await misfitsOf(page);
    expect(overlapping.some((pair) => pair.includes('"Under"'))).toBe(true);
  });
});
