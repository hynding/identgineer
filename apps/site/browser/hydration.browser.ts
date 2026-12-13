import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { LAYOUTS, PAGES, hydrated } from "./pages";

const CLIENT_BUILD = "**/build/site.esm.js";

/**
 * How many times slower than this machine the page's CPU runs (IDG_CPU_THROTTLE, default 1), to
 * check hydration as a slow CI runner does it.
 */
const CPU_THROTTLE = Number(process.env.IDG_CPU_THROTTLE ?? "1");

/** How far down the page the second screen is taken: past a hero as tall as the window. */
const SCROLLED = 700;

/**
 * What only a script draws, after hydration by design: the sandbox's preview, which its frame draws
 * once the page has told it what to, and the identity demo's account block, whose forms need the
 * client that only the browser creates. It is masked in both screens, so its place is still compared:
 * a mask that moved would change the screen as the element would. The tracking demo's consent
 * question is drawn on the server as well, but its buttons are marked as not yet ready until the
 * script gives them a consent object (the library's own state, drawn in place at the same size),
 * so those three buttons alone are masked, and nothing else of the page. The brand demo's editor and swatches
 * write their colours as custom properties of their own surfaces, which the server's markup may not carry
 * (the policy forbids style attributes), so their places are masked and their sizes still compared.
 */
const DRAWN_BY_SCRIPT =
  ".sandbox-stage, .demo-account, .tracking-consent idg-consent-banner idg-button, .brand-demo-colours";

/** The first screen, and the screen after scrolling down by SCROLLED. */
async function screens(page: Page): Promise<[Buffer, Buffer]> {
  const mask = [page.locator(DRAWN_BY_SCRIPT)];
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  const first = await page.screenshot({ animations: "disabled", mask });
  await page.evaluate((y) => {
    window.scrollTo(0, y);
  }, SCROLLED);
  const scrolled = await page.screenshot({ animations: "disabled", mask });
  return [first, scrolled];
}

/**
 * The page as prerendered, with scripts allowed but the client build replaced by an empty module:
 * what a visitor sees before hydration, including what depends on scripting being enabled.
 */
async function prerendered(page: Page, url: string): Promise<[Buffer, Buffer]> {
  await page.route(CLIENT_BUILD, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await page.goto(url);
  const shots = await screens(page);
  await page.unroute(CLIENT_BUILD);
  return shots;
}

/**
 * The share of pixels that differ by more than a step of anti-aliasing. A layer the browser
 * composites on its own (a pinned region) is drawn with slightly different edges, which is no
 * change a visitor sees; a moved, doubled or recoloured element changes thousands of pixels.
 */
async function changedShare(browser: Browser, before: Buffer, after: Buffer): Promise<number> {
  const scratch = await browser.newPage();
  try {
    return await scratch.evaluate(
      async ([first, second]) => {
        const pixels = async (base64: string) => {
          const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("no 2d context");
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        };
        const [a, b] = await Promise.all([pixels(first), pixels(second)]);
        if (a.length !== b.length) return 1;
        let changed = 0;
        for (let index = 0; index < a.length; index += 4) {
          for (let channel = 0; channel < 3; channel += 1) {
            if (Math.abs((a[index + channel] ?? 0) - (b[index + channel] ?? 0)) > 48) {
              changed += 1;
              break;
            }
          }
        }
        return changed / (a.length / 4);
      },
      [before.toString("base64"), after.toString("base64")] as const,
    );
  } finally {
    await scratch.close();
  }
}

// Hydration takes over the prerendered page as it is: nothing in the first screen, or in a screen
// further down, moves, appears twice or changes colour when the client build arrives.
for (const { name, path, component } of PAGES) {
  for (const layout of LAYOUTS) {
    test(`${name} in ${layout} looks the same before and after hydration`, async ({
      page,
      browser,
    }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      if (CPU_THROTTLE > 1) {
        const session = await page.context().newCDPSession(page);
        await session.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
      }
      const url = `${path}?idg-layout=${layout}`;
      const [first, scrolled] = await prerendered(page, url);
      await page.goto(url);
      await hydrated(page, component);
      const [firstAfter, scrolledAfter] = await screens(page);
      expect(await changedShare(browser, first, firstAfter), "the first screen").toBeLessThan(
        0.0001,
      );
      expect(
        await changedShare(browser, scrolled, scrolledAfter),
        `${String(SCROLLED)}px down`,
      ).toBeLessThan(0.0001);
    });
  }
}
