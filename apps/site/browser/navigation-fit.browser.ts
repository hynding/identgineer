import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { settled } from "./misfits";
import { hydrated } from "./pages";

// The top bar gives its navigation the room beside it before it scrolls it: a navigation that is
// a few pixels too wide for the bar is not cut while the bar keeps a wide gap on each side of it.

/** The browser reports a scroll width and a client width as whole pixels, so a navigation that exactly fits may read one over. */
const ROUNDING = 1;

const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/**
 * The looks and widths at which the site's navigation was a few pixels too wide for the bar, by the
 * font a machine draws it in: a wide one (DejaVu Sans is where the browser has none the site names)
 * and a narrower one (Inter). That it fits as soon as the links have the room beside them to is what
 * the next test holds at every width and in every look.
 */
const NEAR_MISSES = {
  wide: [
    { ux: "compact", width: 1152 },
    { ux: "spacious", width: 1366 },
  ],
  narrow: [
    { ux: "comfortable", width: 1152 },
    { ux: "calm", width: 1152 },
  ],
} as const;

/** Whether the page draws its text in DejaVu Sans, which no font the site names is. */
function inDejaVu(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const widthIn = (family: string) => {
      const probe = document.createElement("span");
      probe.textContent = "Components of the identity";
      probe.style.position = "absolute";
      probe.style.whiteSpace = "nowrap";
      if (family) probe.style.fontFamily = family;
      document.body.append(probe);
      const width = probe.getBoundingClientRect().width;
      probe.remove();
      return width;
    };
    return Math.abs(widthIn("") - widthIn("DejaVu Sans")) < 1;
  });
}

async function topBar(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/identity/");
  await hydrated(page, "site-content-page");
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-layout", "top-bar");
  });
}

interface Bar {
  /** How far the navigation scrolls: what it is too wide for the bar by. */
  readonly overflow: number;
  /** The gap on each side of the navigation, and the least one the bar keeps. */
  readonly before: number;
  readonly after: number;
  readonly least: number;
}

function barOf(page: Page): Promise<Bar> {
  return page.evaluate(() => {
    const root = document.querySelector("idg-layout")?.shadowRoot;
    const part = (name: string) => root?.querySelector<HTMLElement>(`[part="${name}"]`);
    const navigation = part("navigation");
    const brand = part("brand");
    const actions = part("actions");
    const shell = root?.querySelector<HTMLElement>(".shell");
    if (!navigation || !brand || !actions || !shell) throw new Error("the layout has no bar");
    const probe = document.createElement("span");
    probe.style.position = "absolute";
    probe.style.display = "block";
    probe.style.inlineSize = "var(--_gap)";
    shell.append(probe);
    const least = probe.getBoundingClientRect().width;
    probe.remove();
    const box = navigation.getBoundingClientRect();
    return {
      overflow: navigation.scrollWidth - navigation.clientWidth,
      before: box.left - brand.getBoundingClientRect().right,
      after: actions.getBoundingClientRect().left - box.right,
      least,
    };
  });
}

test("top-bar: the navigation fits the bar where it was too wide for it by a few pixels", async ({
  page,
}) => {
  await topBar(page);
  const problems: string[] = [];
  for (const { ux, width } of NEAR_MISSES[(await inDejaVu(page)) ? "wide" : "narrow"]) {
    await page.evaluate((value) => {
      document.documentElement.setAttribute("data-ux", value);
    }, ux);
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const { overflow } = await barOf(page);
    if (overflow > ROUNDING)
      problems.push(`${ux} at ${String(width)}px scrolls by ${String(overflow)}px`);
  }
  expect(problems).toEqual([]);
});

test("top-bar: a navigation scrolls only once the gaps beside it are as small as the bar allows", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await topBar(page);
  const problems: string[] = [];
  for (const ux of UX_MODES) {
    await page.evaluate((value) => {
      document.documentElement.setAttribute("data-ux", value);
    }, ux);
    for (let width = 1152; width <= 1600; width += 16) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const { overflow, before, after, least } = await barOf(page);
      if (overflow > ROUNDING && (before > least + 1 || after > least + 1)) {
        problems.push(
          `${ux} at ${String(width)}px scrolls by ${String(overflow)}px with gaps of ${String(Math.round(before))}px and ${String(Math.round(after))}px, the least being ${String(Math.round(least))}px`,
        );
      }
    }
  }
  expect(problems).toEqual([]);
});
