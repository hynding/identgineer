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

const rootPaddingText = (page: Page): Promise<string> =>
  page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingTop);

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
    const action = document.createElement("button");
    action.slot = "actions";
    action.textContent = "Embedded action";
    shell.append(action);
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

test("a layout that pins nothing publishes a bar of no size, whatever the bar it had", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
  await setLinkCount(page, 3);
  expect(Number.parseFloat(await published(page)), "the bar of one row").toBeGreaterThan(0);
  await page.evaluate(() => {
    document.documentElement.dataset.layout = "bento";
  });
  await frames(page, 4);
  expect(await published(page)).toBe("0px");
  expect(await rootPadding(page)).toBe(0);
});

// The top bar pins nothing below 72rem and scrolls away with the page, so the page keeps no room
// for it, though its token is the size of a bar of one row.
test("a top bar too narrow to be pinned leaves the page no room to keep clear of it", async ({
  page,
}) => {
  await openShell(page, { width: 1000, height: 700, layout: "top-bar" });
  await setLinkCount(page, 3);
  expect(await published(page)).toBe("0px");
  expect(await rootPadding(page)).toBe(0);
});

test("a shell that is embedded and then is not publishes the bar it pins again, and none while it is", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
  await setLinkCount(page, 20);
  const wrapped = await inspectBar(page);
  expect(Number.parseFloat(await published(page)), "as the page").toBeCloseTo(wrapped.height, 0);
  await page.locator("#shell").evaluate((host) => {
    host.setAttribute("embedded", "");
  });
  await frames(page, 4);
  expect(await published(page), "embedded").toBe("");
  await page.locator("#shell").evaluate((host) => {
    host.removeAttribute("embedded");
  });
  await frames(page, 4);
  expect(Number.parseFloat(await published(page)), "as the page again").toBeCloseTo(
    wrapped.height,
    0,
  );
});

/** Puts a shell inside the page, below enough content that it can be scrolled under the page's bar. */
async function embedInContent(page: Page): Promise<void> {
  await page.locator("#shell").evaluate((host) => {
    for (let index = 0; index < 6; index += 1) {
      const block = document.createElement("div");
      block.style.blockSize = "300px";
      host.append(block);
    }
    const shell = document.createElement("idg-layout");
    shell.setAttribute("embedded", "");
    shell.setAttribute("data-layout", "centered");
    const start = document.createElement("a");
    start.slot = "brand";
    start.id = "embedded-brand";
    start.href = "#";
    start.textContent = "Brand";
    const link = document.createElement("a");
    link.slot = "navigation";
    link.id = "embedded-link";
    link.href = "#";
    link.textContent = "Link";
    const action = document.createElement("button");
    action.slot = "actions";
    action.id = "embedded-action";
    action.textContent = "Action";
    shell.append(start, link, action);
    host.append(shell);
    for (let index = 0; index < 6; index += 1) {
      const block = document.createElement("div");
      block.style.blockSize = "300px";
      host.append(block);
    }
  });
  await expect(page.locator("idg-layout[embedded].hydrated")).toHaveCount(1);
  await frames(page, 3);
}

for (const [from, to, key] of [
  ["embedded-brand", "embedded-link", "Tab"],
  ["embedded-action", "embedded-link", "Shift+Tab"],
  ["embedded-link", "embedded-action", "Tab"],
] as const) {
  test(`${key} onto ${to} in a shell inside the page does not leave it under the page's wrapped bar`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
    await setLinkCount(page, 20);
    await embedInContent(page);
    const bar = await inspectBar(page);
    // Scrolled so that the element to reach is wholly under the bar, as it is after reading on.
    await page.evaluate(
      ([focused, target, bottom]) => {
        const reach = document.getElementById(target as string);
        if (!reach) throw new Error("missing");
        window.scrollBy(0, reach.getBoundingClientRect().bottom - ((bottom as number) - 2));
        document.getElementById(focused as string)?.focus({ preventScroll: true });
      },
      [from, to, bar.header.bottom],
    );
    await page.keyboard.press(key);
    await frames(page, 3);
    const top = await page.evaluate(
      (target) => ({
        top: document.getElementById(target)?.getBoundingClientRect().top ?? Number.NaN,
        focused: document.activeElement?.id,
      }),
      to,
    );
    expect(top.focused).toBe(to);
    expect(
      top.top,
      "its top, the bar ending at " + String(bar.header.bottom),
    ).toBeGreaterThanOrEqual(bar.header.bottom - 1);
  });
}

// The recipe in the README for what sticks under the bar: the token, or the measured bar less a step
// when it is taller, plus a margin. It has to hold where the token is the size of nothing.
const RECIPE =
  "calc(max(var(--idg-layout-sticky-inset), var(--idg-layout-pinned-inset, 0px) - var(--idg-space-xs)) + var(--idg-space-m))";

for (const layout of ["bento", "side-rail", "magazine", "top-bar"]) {
  test(`${layout}: what follows the recipe for sticking under the bar sticks`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openShell(page, { width: 1280, height: 700, layout });
    if (layout === "top-bar") await setLinkCount(page, 20);
    await page.locator("#shell").evaluate((host, top) => {
      const column = document.createElement("div");
      column.style.setProperty("block-size", "3000px");
      const card = document.createElement("div");
      card.id = "recipe-card";
      card.textContent = "Sticky";
      card.style.setProperty("position", "sticky");
      card.style.setProperty("inset-block-start", top);
      column.append(card);
      host.append(column);
    }, RECIPE);
    await frames(page, 2);
    const resolved = await page.locator("#recipe-card").evaluate((card) => {
      window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY + 1200);
      return getComputedStyle(card).top;
    });
    await frames(page, 2);
    expect(resolved, "what the recipe computes to").not.toBe("auto");
    const top = await page
      .locator("#recipe-card")
      .evaluate((card) => card.getBoundingClientRect().top);
    expect(top, "where it sticks").toBeCloseTo(Number.parseFloat(resolved), 0);
  });
}

// A page opened at an address that names a section is placed before any bar is measured: under the
// padding the token gives. A bar that wraps on its own is taller, and once it is measured the
// section is under it, so it is brought back into view, unless the visitor has scrolled since.
async function openAtTargetBeforeMeasured(page: Page): Promise<number> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
  await setLinkCount(page, 20);
  await page.locator("#shell").evaluate((host) => {
    for (let index = 0; index < 8; index += 1) {
      const block = document.createElement("div");
      block.style.setProperty("block-size", "400px");
      const heading = document.createElement("h2");
      heading.id = `section-${String(index)}`;
      heading.textContent = `Section ${String(index)}`;
      block.append(heading);
      host.append(block);
    }
    // No bar is measured while the shell is the content of the page, as before a script has run.
    host.setAttribute("embedded", "");
  });
  await frames(page, 3);
  expect(await published(page), "nothing measured").toBe("");
  await page.evaluate(() => {
    window.location.hash = "#section-3";
  });
  await frames(page, 3);
  return (await inspectBar(page)).header.bottom;
}

const sectionTop = (page: Page): Promise<number> =>
  page.evaluate(
    () => document.getElementById("section-3")?.getBoundingClientRect().top ?? Number.NaN,
  );

test("a section the address named is brought from under the bar once the bar is measured", async ({
  page,
}) => {
  const barBottom = await openAtTargetBeforeMeasured(page);
  expect(await sectionTop(page), "under the bar before it is measured").toBeLessThan(barBottom - 5);
  await page.locator("#shell").evaluate((host) => {
    host.removeAttribute("embedded");
  });
  await frames(page, 4);
  expect(await sectionTop(page), "from the bar once measured").toBeGreaterThanOrEqual(
    barBottom - 1,
  );
});

test("a visitor who has scrolled since the address was opened is left where they are", async ({
  page,
}) => {
  await openAtTargetBeforeMeasured(page);
  await page.evaluate(() => {
    window.scrollBy(0, 120);
  });
  await frames(page, 2);
  const scrolled = await page.evaluate(() => window.scrollY);
  await page.locator("#shell").evaluate((host) => {
    host.removeAttribute("embedded");
  });
  await frames(page, 4);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

// A page that is none of the shells' own, with shells inside it, has no bar for the page to keep clear
// of, whatever layout its root names.
test("shells inside a page that has no shell of its own leave its scroll padding alone", async ({
  page,
}) => {
  await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
  const bare = await page.evaluate(() => {
    document.getElementById("shell")?.remove();
    return getComputedStyle(document.documentElement).scrollPaddingTop;
  });
  await embed(page, "top-bar");
  expect(await rootPaddingText(page), "with a shell inside").toBe(bare);
  // The shell becomes the page: it is kept clear of, as the page's bar.
  await page.locator("#embedded-shell").evaluate((shell) => {
    shell.removeAttribute("embedded");
  });
  await frames(page, 3);
  expect(await rootPadding(page), "as the page").toBeGreaterThan(0);
  await page.locator("#embedded-shell").evaluate((shell) => {
    shell.setAttribute("embedded", "");
  });
  await frames(page, 3);
  expect(await rootPaddingText(page), "inside it again").toBe(bare);
});

// An embedded shell's items take no negative scroll margin (they are content of the page, cleared
// of its bar like any other), so its drawer keeps no room for the page's bar either: a focused item
// scrolled into view is put at the drawer's own top edge, not as far below it as the page's bar is
// tall.
for (const layout of ["side-rail", "dashboard"]) {
  test(`${layout}: the drawer of a shell inside the page keeps no room for the page's bar`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openShell(page, { width: 1280, height: 700, layout: "top-bar" });
    await setLinkCount(page, 20);
    expect(Number.parseFloat(await published(page)), "the page's bar wraps").toBeGreaterThan(90);
    await page.locator("#shell").evaluate((host, shellLayout) => {
      const box = document.createElement("div");
      box.style.inlineSize = "20rem";
      const shell = document.createElement("idg-layout");
      shell.id = "embedded-shell";
      shell.setAttribute("embedded", "");
      shell.setAttribute("data-layout", shellLayout);
      const brand = document.createElement("a");
      brand.slot = "brand";
      brand.href = "#";
      brand.textContent = "Embedded";
      shell.append(brand);
      for (let index = 0; index < 40; index += 1) {
        const link = document.createElement("a");
        link.slot = "navigation";
        link.id = `embedded-${String(index)}`;
        link.href = "#";
        link.textContent = `Page ${String(index)}`;
        shell.append(link);
      }
      box.append(shell);
      host.append(box);
    }, layout);
    await expect(page.locator("#embedded-shell.hydrated")).toHaveCount(1);
    await page.locator("#embedded-shell").locator('[part="toggle"]').click();
    const drawer = page.locator("#embedded-shell").locator('[part~="drawer"]');
    await expect(drawer).toBeVisible();
    await frames(page, 3);
    await drawer.evaluate((panel) => {
      panel.scrollTop = panel.scrollHeight;
      document.getElementById("embedded-20")?.scrollIntoView({ block: "start" });
    });
    await frames(page, 3);
    const place = await drawer.evaluate((panel) => {
      const link = document.getElementById("embedded-20");
      return (link?.getBoundingClientRect().top ?? Number.NaN) - panel.getBoundingClientRect().top;
    });
    expect(place, "the item below the drawer's top").toBeLessThan(4);
  });
}
