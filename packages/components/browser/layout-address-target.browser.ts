import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { frames } from "./layout-shell-page";

// A page that is not prerendered has its shells' content laid out only once they have rendered,
// after the browser has given up placing the section the address names, which is left wherever the
// page then has it. Each shell brings a section it holds into view as it first renders, unless the
// visitor has scrolled since, whether the shell is the page or sits inside it (issue 86, 80-4).

const PAGE = "/fixtures/layout-address-target.html";

/** Where the section is from the bottom of the page's bar, once every shell has rendered. */
async function openAt(page: Page, id: string): Promise<number> {
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto(`${PAGE}#${id}`);
  await expect(page.locator("idg-layout:not(.hydrated)")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await frames(page, 4);
  return page.evaluate((target) => {
    const bar = document
      .getElementById("shell")
      ?.shadowRoot?.querySelector('[part="header"]')
      ?.getBoundingClientRect().bottom;
    const top = document.getElementById(target)?.getBoundingClientRect().top;
    if (bar === undefined || top === undefined) throw new Error("missing");
    return top - bar;
  }, id);
}

for (const [where, id] of [
  ["the page's shell", "page-target"],
  ["a shell embedded in the page", "embedded-target"],
] as const) {
  test(`a section the address names in ${where} is in view under the bar once it has rendered`, async ({
    page,
  }) => {
    const gap = await openAt(page, id);
    expect(gap, "from the bar to the section").toBeGreaterThanOrEqual(-1);
    expect(gap, "from the bar to the section").toBeLessThan(80);
  });
}

// The browser gives a page reloaded or returned to the place it was left at, which is the top here.
test("a page reloaded at the top stays there", async ({ page }) => {
  await openAt(page, "embedded-target");
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await page.reload();
  await expect(page.locator("idg-layout:not(.hydrated)")).toHaveCount(0);
  await frames(page, 4);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
