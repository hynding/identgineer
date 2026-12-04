import type { Page } from "@playwright/test";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { expect, test } from "./fixtures";

// The consent banner is drawn into every page of the build with a backend, hidden, and the head
// script shows it before the first paint to a visitor the tracker will ask: such a visitor sees it
// in the first paint, where it stays when the page hydrates; one who has chosen, or whose browser
// sends a privacy signal, never sees it; without JavaScript there is none.

const CLIENT_BUILD = "**/build/site.esm.js";
const CONSENT_KEY = "idg.tracking.consent.v1";

/** A page with a long first screen and one with a short one, where the banner is the most text. */
const PAGES = [
  { path: "/", component: "site-home" },
  { path: "/components/idg-divider/", component: "site-content-page" },
] as const;

const WIDTHS = [320, 1440] as const;

/** The banner's box and buttons, as the visitor sees them, or nothing when it is not seen. */
function bannerSeen(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector("idg-consent-banner.site-consent");
    const region = host?.shadowRoot?.querySelector('[role="region"]');
    if (!(region instanceof HTMLElement) || region.getClientRects().length === 0) return null;
    const box = region.getBoundingClientRect();
    return {
      box: [box.x, box.y, box.width, box.height].map(Math.round),
      buttons: [...(host?.shadowRoot?.querySelectorAll("idg-button") ?? [])].map((button) =>
        Math.round(button.getBoundingClientRect().width),
      ),
      name: region.getAttribute("aria-label"),
    };
  });
}

async function recordShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) shifts.push(shift.value);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

function shiftsOf(page: Page): Promise<number> {
  return page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return (window as unknown as { shifts: number[] }).shifts.reduce(
      (sum, value) => sum + value,
      0,
    );
  });
}

async function holdClientBuild(page: Page): Promise<void> {
  await page.route(CLIENT_BUILD, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
}

async function hydratedPage(page: Page, component: string): Promise<void> {
  await page.waitForFunction(
    (tag) => document.querySelector(tag)?.classList.contains("hydrated") === true,
    component,
  );
}

test.describe("the consent banner from the first paint @account-consent", () => {
  test.use({ baseURL: BACKEND_SITE });

  for (const { path, component } of PAGES) {
    for (const width of WIDTHS) {
      test(`is in the first paint of ${path} at ${String(width)}px for a visitor who has not chosen, and stays where it is when the page hydrates`, async ({
        page,
        context,
      }) => {
        await fakeBackend(context);
        await page.setViewportSize({ width, height: 800 });
        await recordShifts(page);
        await holdClientBuild(page);
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        const prerendered = await bannerSeen(page);
        expect(prerendered?.name).toBe("Analytics choice");
        expect(prerendered?.buttons).toHaveLength(3);
        await page.unroute(CLIENT_BUILD);
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        const beforeHydration = await shiftsOf(page);
        await hydratedPage(page, component);
        await page.waitForFunction(() =>
          document.querySelector("idg-consent-banner.site-consent")?.classList.contains("hydrated"),
        );
        expect(await bannerSeen(page)).toEqual(prerendered);
        expect((await shiftsOf(page)) - beforeHydration).toBe(0);
        await expect(
          page.locator("idg-consent-banner").getByRole("button", { name: "Accept analytics" }),
        ).toBeVisible();
      });
    }
  }

  test("is never seen by a visitor who has chosen, before or after the page hydrates", async ({
    page,
    context,
  }) => {
    await fakeBackend(context);
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify({ state: "denied", version: 1, decidedAt: 1 }));
    }, CONSENT_KEY);
    await holdClientBuild(page);
    await page.goto("/");
    expect(await bannerSeen(page)).toBeNull();
    await page.unroute(CLIENT_BUILD);
    await page.goto("/");
    await hydratedPage(page, "site-home");
    expect(await bannerSeen(page)).toBeNull();
  });

  test("is never seen by a visitor whose browser sends Global Privacy Control", async ({
    page,
    context,
  }) => {
    await fakeBackend(context);
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true });
    });
    await holdClientBuild(page);
    await page.goto("/");
    expect(await bannerSeen(page)).toBeNull();
    await page.unroute(CLIENT_BUILD);
    await page.goto("/");
    await hydratedPage(page, "site-home");
    expect(await bannerSeen(page)).toBeNull();
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("is not there, as nothing is tracked", async ({ page }) => {
      await page.goto("/");
      expect(await page.locator("idg-consent-banner.site-consent").count()).toBe(1);
      await expect(page.locator("idg-consent-banner.site-consent")).toBeHidden();
    });
  });
});
