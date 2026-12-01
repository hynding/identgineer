import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";
import { inspectBar, setLinkCount } from "./top-bar-navigation";

// What the page keeps clear of is the bar a shell that is the page pins: not what a shell inside the
// page pins, not what a shell that has gone from the page pinned, and it follows the bar when the
// bar grows in a page that does not grow with it.

const PUBLISHED = "--idg-layout-pinned-inset";

const published = (page: Page): Promise<string> =>
  page.evaluate(
    (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    PUBLISHED,
  );

const rootPadding = (page: Page): Promise<number> =>
  page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
  );

/** A shell inside the page, as a widget or a preview is, with a brand and a navigation long enough to wrap. */
async function embed(page: Page, layout: string): Promise<void> {
  await page.evaluate((shellLayout) => {
    const shell = document.createElement("idg-layout");
    shell.id = "embedded-shell";
    shell.setAttribute("embedded", "");
    shell.setAttribute("data-layout", shellLayout);
    const brand = document.createElement("a");
    brand.slot = "brand";
    brand.href = "#";
    brand.textContent = "Embedded";
    shell.append(brand);
    for (let index = 0; index < 14; index += 1) {
      const link = document.createElement("a");
      link.slot = "navigation";
      link.href = `#embedded-${String(index)}`;
      link.textContent = `Page ${String(index)}`;
      shell.append(link);
    }
    document.body.prepend(shell);
  }, layout);
  await expect(page.locator("#embedded-shell.hydrated")).toHaveCount(1);
  await frames(page, 4);
}

for (const embedded of ["top-bar", "dashboard"]) {
  test(`a ${embedded} shell inside the page publishes no bar, scrolled to or away from`, async ({
    page,
  }) => {
    await openShell(page, { width: 1280, height: 700, layout: "side-rail" });
    const before = { property: await published(page), padding: await rootPadding(page) };
    await embed(page, embedded);
    expect(await published(page), "what the page publishes").toBe(before.property);
    expect(await rootPadding(page), "what the page keeps clear of").toBe(before.padding);
  });
}

test("a page shorter than the window follows the bar as it grows", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, { width: 1280, height: 900, layout: "top-bar" });
  // Only the bar is left, so the page is as tall as the window and no taller.
  await page.evaluate(() => {
    for (const child of [...(document.getElementById("shell")?.children ?? [])]) {
      if (!["brand", "navigation", "actions"].includes((child as HTMLElement).slot)) child.remove();
    }
  });
  await setLinkCount(page, 3);
  const small = await inspectBar(page);
  const hostHeight = () =>
    page.locator("#shell").evaluate((host) => host.getBoundingClientRect().height);
  const before = await hostHeight();
  expect(await rootPadding(page)).toBeCloseTo(small.header.bottom, 0);
  await setLinkCount(page, 20);
  const wrapped = await inspectBar(page);
  expect(wrapped.height, "the bar grows").toBeGreaterThan(small.height + 20);
  expect(await hostHeight(), "the page does not grow with it").toBeCloseTo(before, 0);
  expect(await rootPadding(page)).toBeCloseTo(wrapped.header.bottom, 0);
});

test("a shell taken from the page takes its bar from what the page keeps clear of", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
  await setLinkCount(page, 20);
  const wrapped = await inspectBar(page);
  expect(Number.parseFloat(await published(page))).toBeCloseTo(wrapped.height, 0);
  await page.evaluate(() => {
    const host = document.getElementById("shell");
    if (!host?.parentElement) throw new Error("missing");
    const { parentElement } = host;
    const next = host.nextSibling;
    host.remove();
    (window as unknown as { putBack: () => void }).putBack = () => {
      parentElement.insertBefore(host, next);
    };
  });
  await frames(page, 3);
  expect(await published(page), "with no shell").toBe("");
  await page.evaluate(() => {
    (window as unknown as { putBack: () => void }).putBack();
  });
  await frames(page, 4);
  expect(Number.parseFloat(await published(page)), "put back").toBeCloseTo(wrapped.height, 0);
});

test("a layout that pins nothing publishes nothing, whatever the bar it had", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
  await setLinkCount(page, 3);
  expect(Number.parseFloat(await published(page)), "the bar of one row").toBeGreaterThan(0);
  await page.evaluate(() => {
    document.documentElement.dataset.layout = "bento";
  });
  await frames(page, 4);
  expect(await published(page)).toBe("");
});
