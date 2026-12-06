import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { settled } from "./misfits";
import { hydrated, inDejaVu } from "./pages";

// The top bar gives its navigation the room beside it before it wraps it: a navigation that is a few
// pixels too wide for the bar is not wrapped while the bar keeps a wide gap on each side of it, and
// one that does not fit one row wraps, never scrolls, and never leaves a link alone on a row.

/** The browser reports a scroll width and a client width as whole pixels, so a navigation that exactly fits may read one over. */
const ROUNDING = 1;

const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/**
 * The looks and widths at which the site's navigation just fits the bar, by 2px, and just does not,
 * by 2px, by the font a machine draws it in: a wide one (DejaVu Sans is where the browser has none
 * the site names, as on CI) and a narrower one (Inter). Measured with both actions in the bar: read
 * at every pixel from 1152 to 1920px in every UX mode, each look named here goes from two rows to
 * one once, at the width between its two points, and the looks left out are one row from 1152px in
 * that font. A change to the bar or its actions of more than 2px either way moves one of them.
 */
const NEAR_MISSES = {
  wide: {
    fits: [
      { ux: "compact", width: 1165 },
      { ux: "comfortable", width: 1257 },
      { ux: "calm", width: 1287 },
      { ux: "playful", width: 1333 },
      { ux: "guided", width: 1341 },
      { ux: "spacious", width: 1411 },
      { ux: "focus", width: 1549 },
    ],
    wraps: [
      { ux: "compact", width: 1161 },
      { ux: "comfortable", width: 1253 },
      { ux: "calm", width: 1283 },
      { ux: "playful", width: 1329 },
      { ux: "guided", width: 1337 },
      { ux: "spacious", width: 1407 },
      { ux: "focus", width: 1545 },
    ],
  },
  narrow: {
    fits: [
      { ux: "comfortable", width: 1189 },
      { ux: "calm", width: 1219 },
      { ux: "playful", width: 1268 },
      { ux: "guided", width: 1278 },
      { ux: "spacious", width: 1344 },
      { ux: "focus", width: 1475 },
    ],
    wraps: [
      { ux: "comfortable", width: 1185 },
      { ux: "calm", width: 1215 },
      { ux: "playful", width: 1264 },
      { ux: "guided", width: 1274 },
      { ux: "spacious", width: 1340 },
      { ux: "focus", width: 1471 },
    ],
  },
} as const;

async function topBar(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/identity/");
  await hydrated(page, "site-content-page");
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-layout", "top-bar");
  });
}

interface Bar {
  /** How far the navigation's content reaches past its box, along it and across it. */
  readonly scrollsAcross: number;
  readonly scrollsAlong: number;
  /** The number of links in each row, top to bottom. */
  readonly rows: readonly number[];
}

function barOf(page: Page): Promise<Bar> {
  return page.evaluate(() => {
    const navigation = document
      .querySelector("idg-layout")
      ?.shadowRoot?.querySelector<HTMLElement>('[part="navigation"]');
    if (!navigation) throw new Error("the layout has no bar");
    const rows = new Map<number, number>();
    for (const link of document.querySelectorAll<HTMLElement>('a[slot="navigation"]')) {
      if (!link.checkVisibility()) continue;
      const top = Math.round(link.getBoundingClientRect().top);
      rows.set(top, (rows.get(top) ?? 0) + 1);
    }
    return {
      scrollsAcross: navigation.scrollWidth - navigation.clientWidth,
      scrollsAlong: navigation.scrollHeight - navigation.clientHeight,
      rows: [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, count]) => count),
    };
  });
}

test("top-bar: the links of the navigation are one row where they just fit the bar", async ({
  page,
}) => {
  await topBar(page);
  const problems: string[] = [];
  for (const { ux, width } of NEAR_MISSES[(await inDejaVu(page)) ? "wide" : "narrow"].fits) {
    await page.evaluate((value) => {
      document.documentElement.setAttribute("data-ux", value);
    }, ux);
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const { scrollsAcross, rows } = await barOf(page);
    if (rows.length > 1 || scrollsAcross > ROUNDING) {
      problems.push(
        `${ux} at ${String(width)}px is ${rows.join("+")} links, scrolling by ${String(scrollsAcross)}px`,
      );
    }
  }
  expect(problems).toEqual([]);
});

test("top-bar: the links of the navigation wrap, and do not scroll, where they just do not fit the bar", async ({
  page,
}) => {
  await topBar(page);
  const problems: string[] = [];
  for (const { ux, width } of NEAR_MISSES[(await inDejaVu(page)) ? "wide" : "narrow"].wraps) {
    await page.evaluate((value) => {
      document.documentElement.setAttribute("data-ux", value);
    }, ux);
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const { scrollsAcross, rows } = await barOf(page);
    if (rows.length < 2 || rows.includes(1) || scrollsAcross > ROUNDING) {
      problems.push(
        `${ux} at ${String(width)}px is ${rows.join("+")} links, scrolling by ${String(scrollsAcross)}px`,
      );
    }
  }
  expect(problems).toEqual([]);
});

test("top-bar: a navigation too long for one row wraps, and never scrolls or leaves a link alone, in every look", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await topBar(page);
  const problems: string[] = [];
  for (const ux of UX_MODES) {
    await page.evaluate((value) => {
      document.documentElement.setAttribute("data-ux", value);
    }, ux);
    for (let width = 1152; width <= 1920; width += 16) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const { scrollsAcross, scrollsAlong, rows } = await barOf(page);
      const where = `${ux} at ${String(width)}px`;
      if (scrollsAcross > ROUNDING || scrollsAlong > ROUNDING) problems.push(`${where} scrolls`);
      if (rows.length > 1 && rows.includes(1)) {
        problems.push(`${where} has a link alone on a row (${rows.join("+")})`);
      }
    }
  }
  expect(problems).toEqual([]);
});
