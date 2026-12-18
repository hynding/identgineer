import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";
import { withClientBuild, withoutClientBuild } from "./without-client-build";

// A top bar that wraps its navigation is taller than the one row the layout's token names. What the
// site pins under it (the card of "On this page") stays below it as drawn, a section a link opens
// lands a small distance under it, and a page that is prerendered looks the same before a script has
// run as after.

const PATH = "/docs/theming/";
const EXTRA_LINKS = 6;
const PROBE = ".probe";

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
  await withoutClientBuild(page);
  // A new document, not a move within the one that has hydrated.
  await page.goto("about:blank");
  await page.goto(`${PATH}#${id}`);
  await page.evaluate(() => document.fonts.ready);
  const before = await landing(page, id);
  await withClientBuild(page);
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

test("focus moved onto a link that is wholly under a wrapped bar brings it from under it", async ({
  page,
}) => {
  await openBar(page, true);
  const bottom = await barBottom(page);
  expect(bottom, "the bar wraps").toBeGreaterThan(100);
  // Links of the page's own, after its sections, far enough apart that each can be under the bar alone.
  const count = await page.evaluate(() => {
    for (const [index, heading] of [...document.querySelectorAll(".prose h2")].entries()) {
      const link = document.createElement("a");
      link.className = "probe";
      link.href = `#probe-${String(index)}`;
      link.textContent = `Probe ${String(index)}`;
      heading.after(link);
    }
    return document.querySelectorAll(".probe").length;
  });
  expect(count, "links to reach").toBeGreaterThan(5);
  const hidden: string[] = [];
  for (const index of [1, 2, 3, 4]) {
    // The link is wholly under the bar but in the window, where the token's one row would call it
    // in view, as it is after reading on past it.
    await page.evaluate(
      ({ at, edge, selector }) => {
        const links = [...document.querySelectorAll<HTMLElement>(selector)];
        const reach = links[at];
        if (!reach) throw new Error("missing");
        window.scrollBy(0, reach.getBoundingClientRect().top - edge / 2);
      },
      { at: index, edge: bottom, selector: PROBE },
    );
    await page.evaluate((at) => {
      document.querySelectorAll<HTMLElement>(".probe")[at]?.focus();
    }, index);
    await frame(page, 2);
    const found = await page.evaluate(() => {
      const element = document.activeElement;
      return {
        top: element?.getBoundingClientRect().top ?? Number.NaN,
        label: element?.textContent.trim().slice(0, 30),
      };
    });
    if (!(found.top >= bottom - 1)) {
      hidden.push(
        `link ${String(index)} "${found.label ?? ""}" is at ${String(Math.round(found.top))}, the bar ends at ${String(Math.round(bottom))}`,
      );
    }
  }
  expect(hidden).toEqual([]);
});

test("a page the address opens at a section under a bar of one row does not move as it hydrates", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(PATH);
  await hydrated(page, "site-content-page");
  const id = await sectionId(page);
  await page.addInitScript(() => {
    const places: number[] = [];
    Object.assign(window, { places });
    addEventListener(
      "scroll",
      () => {
        places.push(window.scrollY);
      },
      { capture: true, passive: true },
    );
  });
  await page.goto("about:blank");
  await page.goto(`${PATH}#${id}`);
  await hydrated(page, "site-content-page");
  await page.evaluate(() => document.fonts.ready);
  await frame(page, 3);
  const places = await page.evaluate(
    () => (window as unknown as { places: number[] }).places,
  );
  expect(new Set(places).size, `the page was scrolled to ${places.join(", ")}`).toBe(1);
});

// Where the layout pins nothing (the top bar below 72rem, the dashboard below 40rem), the bar scrolls
// away with the page and a section a link opens lands a space from the top of the window, as it does
// in the layouts that never pin anything: not under room kept for a bar that is not there.
for (const look of [
  { layout: "top-bar", width: 1000 },
  { layout: "top-bar", width: 390 },
  { layout: "dashboard", width: 390 },
]) {
  test(`a section a link opens in ${look.layout} at ${String(look.width)}px, where nothing is pinned, lands a space from the top`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: look.width, height: 800 });
    const query = `?idg-layout=${look.layout}`;
    await page.goto(`${PATH}${query}`);
    await hydrated(page, "site-content-page");
    const id = await sectionId(page);
    const room = await spaceM(page);
    const top = (): Promise<number> =>
      page.evaluate(
        (target) => document.getElementById(target)?.getBoundingClientRect().top ?? Number.NaN,
        id,
      );
    await page.evaluate((target) => {
      window.location.hash = `#${target}`;
    }, id);
    await frame(page, 3);
    const followed = await top();
    expect(followed, "a link followed").toBeGreaterThanOrEqual(room - 3);
    expect(followed, "a link followed").toBeLessThanOrEqual(room + 3);
    await page.goto("about:blank");
    await page.goto(`${PATH}${query}#${id}`);
    await hydrated(page, "site-content-page");
    await page.evaluate(() => document.fonts.ready);
    await frame(page, 3);
    const opened = await top();
    expect(opened, "the address opened").toBeGreaterThanOrEqual(room - 3);
    expect(opened, "the address opened").toBeLessThanOrEqual(room + 3);
  });
}
