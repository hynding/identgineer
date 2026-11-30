import type { Page } from "@playwright/test";
import { DESIGNS, SCHEMES, applyAxes } from "./axes";
import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";

// A navigation longer than the top bar scrolls along itself, and says so: each edge that has more
// beyond it is shaded, so a link out of sight is not out of mind, on the side where the links are,
// whichever way the page reads. The shade is drawn by the box itself, with no script and no scroll-
// driven animation, so every engine draws it. A navigation that fits has no shade.

const MINIMUM_CONTRAST = 3;
const CUE_WIDTH = 1440;

interface Edges {
  /** Luminance of the top pixel at the left edge, at the right edge, and between the links. */
  left: number;
  right: number;
  bar: number;
  scrolls: number;
}

async function addLinks(page: Page, count: number) {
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

async function scrollTo(page: Page, where: "start" | "middle" | "end") {
  await page.locator("#shell").evaluate((host, target) => {
    const navigation = host.shadowRoot?.querySelector<HTMLElement>('[part="navigation"]');
    if (!navigation) throw new Error("missing");
    const room = navigation.scrollWidth - navigation.clientWidth;
    const sign = getComputedStyle(navigation).direction === "rtl" ? -1 : 1;
    const share = target === "start" ? 0 : target === "middle" ? 0.5 : 1;
    navigation.scrollTo({ left: sign * room * share });
  }, where);
  await frames(page, 3);
}

/** What is drawn at the top row of the navigation's box: its two edges and, as the bar, its middle. */
async function edges(page: Page): Promise<Edges> {
  const box = await page.locator("#shell").evaluate((host) => {
    const navigation = host.shadowRoot?.querySelector<HTMLElement>('[part="navigation"]');
    if (!navigation) throw new Error("missing");
    const rect = navigation.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      scrolls: navigation.scrollWidth - navigation.clientWidth,
    };
  });
  const picture = await page.screenshot({
    clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 4) },
  });
  const luminances = await page.evaluate(
    async ({ base64, width }) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no canvas");
      context.drawImage(bitmap, 0, 0);
      const scale = bitmap.width / width;
      const at = (x: number) => {
        const [red = 0, green = 0, blue = 0] = context.getImageData(
          Math.min(bitmap.width - 1, Math.max(0, Math.round(x * scale))),
          1,
          1,
          1,
        ).data;
        const linear = (value: number) => {
          const unit = value / 255;
          return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
      };
      return { left: at(0), right: at(width - 1), bar: at(width / 2) };
    },
    { base64: picture.toString("base64"), width: box.width },
  );
  return { ...luminances, scrolls: box.scrolls };
}

function contrast(first: number, second: number): number {
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

for (const direction of ["ltr", "rtl"] as const) {
  test.describe(`a navigation that scrolls along the top bar, reading ${direction}`, () => {
    test("shades the edge it has more beyond, and no other", async ({ page }) => {
      await openShell(page, { width: CUE_WIDTH, layout: "top-bar", direction });
      await addLinks(page, 20);
      // The links start at the inline start: the left in a page read left to right.
      const [startSide, endSide] =
        direction === "ltr" ? (["left", "right"] as const) : (["right", "left"] as const);
      await scrollTo(page, "start");
      const atStart = await edges(page);
      expect(atStart.scrolls, "the navigation scrolls").toBeGreaterThan(0);
      expect(contrast(atStart[endSide], atStart.bar), "more beyond the end").toBeGreaterThanOrEqual(
        MINIMUM_CONTRAST,
      );
      expect(contrast(atStart[startSide], atStart.bar), "nothing beyond the start").toBeLessThan(
        1.1,
      );
      await scrollTo(page, "middle");
      const between = await edges(page);
      expect(contrast(between.left, between.bar), "more beyond the left").toBeGreaterThanOrEqual(
        MINIMUM_CONTRAST,
      );
      expect(contrast(between.right, between.bar), "more beyond the right").toBeGreaterThanOrEqual(
        MINIMUM_CONTRAST,
      );
      await scrollTo(page, "end");
      const atEnd = await edges(page);
      expect(contrast(atEnd[startSide], atEnd.bar), "more beyond the start").toBeGreaterThanOrEqual(
        MINIMUM_CONTRAST,
      );
      expect(contrast(atEnd[endSide], atEnd.bar), "nothing beyond the end").toBeLessThan(1.1);
    });

    test("has no shade where it fits", async ({ page }) => {
      await openShell(page, { width: CUE_WIDTH, layout: "top-bar", direction });
      const fits = await edges(page);
      expect(fits.scrolls).toBeLessThanOrEqual(0);
      expect(contrast(fits.left, fits.bar)).toBeLessThan(1.1);
      expect(contrast(fits.right, fits.bar)).toBeLessThan(1.1);
    });
  });
}

// The shade is the text's colour over the bar, so what it stands out by follows the look.
test.describe("the shade of a navigation that scrolls stands out from the bar in every look", () => {
  for (const design of DESIGNS) {
    for (const scheme of SCHEMES) {
      test(`${design}, ${scheme}`, async ({ page }) => {
        await openShell(page, { width: CUE_WIDTH, layout: "top-bar" });
        await applyAxes(page, { design, scheme });
        await addLinks(page, 20);
        await scrollTo(page, "start");
        const atStart = await edges(page);
        expect(contrast(atStart.right, atStart.bar)).toBeGreaterThanOrEqual(MINIMUM_CONTRAST);
      });
    }
  }
});
