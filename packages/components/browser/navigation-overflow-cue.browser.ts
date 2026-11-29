import { expect, test } from "./fixtures";
import { DEFAULT_WIDTH, frames, openShell } from "./layout-shell-page";

// A navigation longer than the top bar scrolls along itself, and says so: each edge that has more
// beyond it is shaded, so a link out of sight is not out of mind. A navigation that fits has no shade.

function shades(page: import("@playwright/test").Page) {
  return page.locator("#shell").evaluate((host) => {
    const navigation = host.shadowRoot?.querySelector<HTMLElement>('[part="navigation"]');
    if (!navigation) throw new Error("missing");
    // The two shades are two backgrounds, the start's first, and what is animated is their widths.
    const [start = 0, end = 0] = getComputedStyle(navigation)
      .backgroundSize.split(",")
      .map((size) => Number.parseFloat(size) || 0);
    return { scrolls: navigation.scrollWidth - navigation.clientWidth, start, end };
  });
}

async function addLinks(page: import("@playwright/test").Page, count: number) {
  await page.evaluate((many) => {
    const host = document.getElementById("shell");
    for (let index = 0; index < many; index += 1) {
      const link = document.createElement("a");
      link.slot = "navigation";
      link.href = `#more-${String(index)}`;
      link.textContent = `Another section ${String(index)}`;
      host?.append(link);
    }
  }, count);
  await frames(page, 3);
}

test("a navigation that scrolls along the top bar shades the edge it has more beyond", async ({
  page,
}) => {
  await openShell(page, { width: DEFAULT_WIDTH, layout: "top-bar" });
  await addLinks(page, 20);
  const atStart = await shades(page);
  expect(atStart.scrolls, "the navigation scrolls").toBeGreaterThan(0);
  expect(atStart.start, "nothing beyond the start").toBe(0);
  expect(atStart.end, "more beyond the end").toBeGreaterThan(0);
  await page.locator("#shell").evaluate((host) => {
    const navigation = host.shadowRoot?.querySelector<HTMLElement>('[part="navigation"]');
    navigation?.scrollTo({ left: navigation.scrollWidth });
  });
  await frames(page, 3);
  const atEnd = await shades(page);
  expect(atEnd.start, "more beyond the start").toBeGreaterThan(0);
  expect(atEnd.end, "nothing beyond the end").toBe(0);
});

test("a navigation that fits the top bar has no shade", async ({ page }) => {
  await openShell(page, { width: DEFAULT_WIDTH, layout: "top-bar" });
  const fits = await shades(page);
  expect(fits.scrolls).toBeLessThanOrEqual(0);
  expect(fits.start).toBe(0);
  expect(fits.end).toBe(0);
});
