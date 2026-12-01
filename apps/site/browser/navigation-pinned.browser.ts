import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";

// A top bar that wraps its navigation is taller than the one row the layout's token names. What the
// site pins under it (the card of "On this page") stays below it as drawn, a section a link opens
// lands a small distance under it, and a page that is prerendered looks the same before a script has
// run as after.

const CLIENT_BUILD = "**/build/site.esm.js";
const PATH = "/docs/theming/";
const EXTRA_LINKS = 6;

async function frame(page: Page, count = 2): Promise<void> {
  await page.evaluate(async (times) => {
    for (let index = 0; index < times; index += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }, count);
}

/** The top bar at 1280px with the navigation long enough to wrap, or at 1920px with the site's own. */
async function openBar(page: Page, wrapped: boolean): Promise<void> {
  await page.setViewportSize(wrapped ? { width: 1280, height: 800 } : { width: 1920, height: 900 });
  await page.goto(PATH);
  await hydrated(page, "site-content-page");
  await page.evaluate(
    ({ extra, many }) => {
      document.documentElement.setAttribute("data-layout", "top-bar");
      document.documentElement.setAttribute("data-ux", many ? "focus" : "comfortable");
      if (!many) return;
      // Enough links that the bar wraps in whichever font the machine draws.
      const host = document.querySelector("idg-layout");
      for (let index = 0; index < extra; index += 1) {
        const link = document.createElement("a");
        link.slot = "navigation";
        link.href = `#extra-${String(index)}`;
        link.textContent = `More ${String(index)}`;
        host?.append(link);
      }
    },
    { extra: EXTRA_LINKS, many: wrapped },
  );
  await page.evaluate(() => document.fonts.ready);
  await frame(page);
}

function barBottom(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document
        .querySelector("idg-layout")
        ?.shadowRoot?.querySelector('[part="header"]')
        ?.getBoundingClientRect().bottom ?? Number.NaN,
  );
}

/** The distance from the bottom of the bar to the top of a section the address names, once the page has opened at it. */
async function landing(page: Page, id: string): Promise<number> {
  await frame(page, 3);
  return page.evaluate(
    (target) =>
      (document.getElementById(target)?.getBoundingClientRect().top ?? Number.NaN) -
      (document
        .querySelector("idg-layout")
        ?.shadowRoot?.querySelector('[part="header"]')
        ?.getBoundingClientRect().bottom ?? Number.NaN),
    id,
  );
}

function spaceM(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.blockSize = "var(--idg-space-m)";
    probe.style.position = "absolute";
    document.body.append(probe);
    const size = probe.getBoundingClientRect().height;
    probe.remove();
    return size;
  });
}

async function sectionId(page: Page): Promise<string> {
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll(".prose h2[id]")].map((heading) => heading.id),
  );
  const id = ids[2];
  if (id === undefined) throw new Error("the page has too few sections");
  return id;
}

test("the card of the page's sections stays below a wrapped bar while the page scrolls", async ({
  page,
}) => {
  await openBar(page, true);
  const bottom = await barBottom(page);
  expect(bottom, "the bar wraps").toBeGreaterThan(100);
  const tops: number[] = [];
  for (const y of [300, 900, 1600, 2400]) {
    await page.evaluate((to) => {
      window.scrollTo(0, to);
    }, y);
    await frame(page, 1);
    tops.push(
      await page.evaluate(
        () =>
          document
            .querySelector("idg-layout")
            ?.shadowRoot?.querySelector('[part="aside"]')
            ?.getBoundingClientRect().top ?? Number.NaN,
      ),
    );
  }
  expect(
    tops.every((top) => top >= bottom - 0.5),
    `${tops.join(", ")} below ${String(bottom)}`,
  ).toBe(true);
  expect(
    tops.some((top) => Math.abs(top - bottom) < 40),
    `the card was pinned: ${tops.join(", ")}`,
  ).toBe(true);
});

test("a section a link opens lands a small distance under a wrapped bar", async ({ page }) => {
  await openBar(page, true);
  const bottom = await barBottom(page);
  expect(bottom, "the bar wraps").toBeGreaterThan(100);
  const room = await spaceM(page);
  const id = await sectionId(page);
  await page.evaluate((target) => {
    window.location.hash = `#${target}`;
  }, id);
  const gap = await landing(page, id);
  expect(gap, "from the bar to the section").toBeGreaterThanOrEqual(room - 3);
  expect(gap, "from the bar to the section").toBeLessThanOrEqual(room + 3);
});

test("a section the address opens lands as far under a bar of one row before a script has run as after", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(PATH);
  await hydrated(page, "site-content-page");
  const id = await sectionId(page);
  const room = await spaceM(page);
  await page.route(CLIENT_BUILD, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  // A new document, not a move within the one that has hydrated.
  await page.goto("about:blank");
  await page.goto(`${PATH}#${id}`);
  await page.evaluate(() => document.fonts.ready);
  const before = await landing(page, id);
  await page.unroute(CLIENT_BUILD);
  await page.goto("about:blank");
  await page.goto(`${PATH}#${id}`);
  await hydrated(page, "site-content-page");
  await page.evaluate(() => document.fonts.ready);
  const after = await landing(page, id);
  expect(before, "before").toBeGreaterThanOrEqual(room - 3);
  expect(Math.abs(before - after), `${String(before)} before, ${String(after)} after`).toBeLessThan(
    4,
  );
});

test("a section the address opens, under a bar that wraps on its own, lands a space under it once the page has run", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const query = "?idg-layout=top-bar&idg-ux=focus";
  await page.goto(`${PATH}${query}`);
  await hydrated(page, "site-content-page");
  const id = await sectionId(page);
  const room = await spaceM(page);
  // A new document, as a visitor who follows a link with the section in its address opens.
  await page.goto("about:blank");
  await page.goto(`${PATH}${query}#${id}`);
  await hydrated(page, "site-content-page");
  await page.evaluate(() => document.fonts.ready);
  expect(await barBottom(page), "the bar wraps by itself").toBeGreaterThan(100);
  const gap = await landing(page, id);
  expect(gap, "from the bar to the section").toBeGreaterThanOrEqual(room - 3);
  expect(gap, "from the bar to the section").toBeLessThanOrEqual(room + 3);
});

test("Tab and Shift+Tab never leave a link of the page under a wrapped bar", async ({ page }) => {
  await openBar(page, true);
  const bottom = await barBottom(page);
  expect(bottom, "the bar wraps").toBeGreaterThan(100);
  await page.evaluate(() => {
    window.scrollTo(0, 700);
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const hidden: string[] = [];
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let step = 0; step < 14; step += 1) {
      await page.keyboard.press(key);
      await frame(page, 1);
      const found = await page.evaluate(() => {
        const element = document.activeElement;
        if (!element?.closest("idg-layout > :not([slot])")) return undefined;
        const box = element.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, label: element.textContent.trim().slice(0, 30) };
      });
      if (found && found.bottom > 0 && found.top < bottom - 0.5) {
        hidden.push(
          `${key} ${String(step)}: "${found.label}" is at ${String(Math.round(found.top))} to ${String(Math.round(found.bottom))}, the bar ends at ${String(Math.round(bottom))}`,
        );
      }
    }
  }
  expect(hidden).toEqual([]);
});
