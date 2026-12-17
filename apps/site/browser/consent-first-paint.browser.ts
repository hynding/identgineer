import type { Page } from "@playwright/test";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { withClientBuild, withoutClientBuild } from "./without-client-build";
import { watchPage } from "./watch-page";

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

/**
 * Waits until the client build has taken the element `selector` finds over: the prerendered markup already carries the
 * class `hydrated`, so it waits on the element being defined and its component ready instead.
 */
async function hydratedPage(page: Page, selector: string): Promise<void> {
  const tag = selector.split(".")[0] ?? selector;
  await page.waitForFunction((name) => customElements.get(name) !== undefined, tag);
  await page.evaluate(async (found) => {
    const element = document.querySelector<Element & { componentOnReady?: () => Promise<unknown> }>(
      found,
    );
    if (element?.componentOnReady === undefined) throw new Error(`${found} was not hydrated`);
    await element.componentOnReady();
  }, selector);
}

/** The banner's three inner buttons, as `aria-disabled` says of each, and the one with focus. */
function bannerButtons(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector("idg-consent-banner.site-consent");
    const inner = [...(host?.shadowRoot?.querySelectorAll("idg-button") ?? [])].map(
      (button) => button.shadowRoot?.querySelector("button") ?? null,
    );
    const focused = inner.findIndex((button) => {
      const root = button?.getRootNode();
      return root instanceof ShadowRoot && root.activeElement === button;
    });
    return {
      unavailable: inner.map((button) => button?.getAttribute("aria-disabled") ?? null),
      focused,
      marked: inner.map((button) => (button as { mark?: boolean } | null)?.mark === true),
    };
  });
}

/** Holds the client build until the returned function is called. */
async function heldClientBuild(page: Page): Promise<() => void> {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(CLIENT_BUILD, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

/** Whether the root carries the mark under which the stylesheet shows the banner. */
function marked(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.hasAttribute("data-idg-consent-asking"));
}

/** Stores a choice in the first page of the context only, as if it had been made before. */
async function choiceMadeBefore(page: Page, state: "granted" | "denied"): Promise<void> {
  await page.context().addInitScript(
    ([key, choice]) => {
      if (sessionStorage.getItem("seeded") !== null) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem(key, JSON.stringify({ state: choice, version: 1, decidedAt: 5 }));
    },
    [CONSENT_KEY, state] as const,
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
        await withoutClientBuild(page);
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        const prerendered = await bannerSeen(page);
        expect(prerendered?.name).toBe("Analytics choice");
        expect(prerendered?.buttons).toHaveLength(3);
        await withClientBuild(page);
        // The client build is held back, so the page is measured before it hydrates.
        const release = await heldClientBuild(page);
        await page.goto(path, { waitUntil: "commit" });
        await expect.poll(() => bannerSeen(page)).toEqual(prerendered);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate((tag) => customElements.get(tag), component)).toBeUndefined();
        const beforeHydration = await shiftsOf(page);
        release();
        await hydratedPage(page, component);
        await hydratedPage(page, "idg-consent-banner.site-consent");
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
    await withoutClientBuild(page);
    await page.goto("/");
    expect(await bannerSeen(page)).toBeNull();
    await withClientBuild(page);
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
    await withoutClientBuild(page);
    await page.goto("/");
    expect(await bannerSeen(page)).toBeNull();
    await withClientBuild(page);
    await page.goto("/");
    await hydratedPage(page, "site-home");
    expect(await bannerSeen(page)).toBeNull();
  });

  test("has its buttons unavailable until the page hydrates, where a press stores nothing, and then available in place, with focus kept, nothing moved and axe clean in both states", async ({
    page,
    context,
  }) => {
    await fakeBackend(context);
    await page.setViewportSize({ width: 320, height: 800 });
    await recordShifts(page);
    const release = await heldClientBuild(page);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForFunction(
      () =>
        document
          .querySelector("idg-consent-banner.site-consent")
          ?.shadowRoot?.querySelector("idg-button.choose") != null,
    );
    await page.evaluate(() => document.fonts.ready);
    const before = await bannerSeen(page);
    expect(before?.name).toBe("Analytics choice");
    await page.evaluate(() => {
      const accept = document
        .querySelector("idg-consent-banner.site-consent")
        ?.shadowRoot?.querySelector("idg-button.accept")
        ?.shadowRoot?.querySelector("button");
      if (!(accept instanceof HTMLButtonElement)) throw new Error("no accept button");
      Object.assign(accept, { mark: true });
      accept.focus();
    });
    await page.keyboard.press("Enter");
    expect(await bannerButtons(page)).toEqual({
      unavailable: ["true", "true", "true"],
      focused: 1,
      marked: [false, true, false],
    });
    await expectNoAxeViolations(page);
    const shiftsBefore = await shiftsOf(page);
    release();
    await hydratedPage(page, "idg-consent-banner.site-consent");
    await expect
      .poll(async () => (await bannerButtons(page)).unavailable)
      .toEqual([null, null, null]);
    expect(await bannerButtons(page)).toEqual({
      unavailable: [null, null, null],
      focused: 1,
      marked: [false, true, false],
    });
    expect(await page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY)).toBeNull();
    expect(await bannerSeen(page)).toEqual(before);
    expect((await shiftsOf(page)) - shiftsBefore).toBe(0);
    await expectNoAxeViolations(page);
  });

  test("comes back for a visitor who chose before the page loaded and then withdraws, and goes once one chooses", async ({
    page,
    context,
  }) => {
    await fakeBackend(context);
    await choiceMadeBefore(page, "granted");
    await page.goto("/identity/");
    await hydratedPage(page, "site-content-page");
    await hydratedPage(page, "idg-consent-banner.site-consent");
    expect(await bannerSeen(page)).toBeNull();
    expect(await marked(page)).toBe(false);
    await page.getByRole("button", { name: "Analytics choices" }).click();
    await page.getByRole("button", { name: "Withdraw consent and erase" }).click();
    await page.getByRole("button", { name: "Yes, withdraw and erase" }).click();
    await page.keyboard.press("Escape");
    await expect.poll(() => bannerSeen(page)).toMatchObject({ name: "Analytics choice" });
    expect(await marked(page)).toBe(true);
    await page
      .locator("idg-consent-banner.site-consent")
      .getByRole("button", { name: "Decline" })
      .click();
    await expect.poll(() => marked(page)).toBe(false);
    expect(await bannerSeen(page)).toBeNull();
  });

  test("comes back when the choice is cleared in another tab", async ({
    page,
    context,
    baseURL,
  }) => {
    await fakeBackend(context);
    await choiceMadeBefore(page, "denied");
    await page.goto("/");
    await hydratedPage(page, "site-home");
    await hydratedPage(page, "idg-consent-banner.site-consent");
    expect(await bannerSeen(page)).toBeNull();
    const other = await context.newPage();
    const otherProblems = await watchPage(other, baseURL ?? "http://invalid");
    await other.goto("/identity/");
    await other.evaluate((key) => {
      localStorage.removeItem(key);
    }, CONSENT_KEY);
    await expect.poll(() => bannerSeen(page)).toMatchObject({ name: "Analytics choice" });
    expect(await marked(page)).toBe(true);
    expect(otherProblems).toEqual([]);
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
