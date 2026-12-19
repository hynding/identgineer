import type { BrowserContext, Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { drawn } from "./account-page";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { expect, test } from "./fixtures";
import { ENGINES, misfitsOf, settled } from "./misfits";
import { LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { accountFitTag } from "./parts";

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** The smallest phone in common use, a phone, a tablet, a desktop window and the widest one. */
const WIDTHS = [320, 390, 820, 1440, 1920] as const;

/**
 * A long name of a property, in words. The longest names and paths a backend may send, in one
 * unbroken word, are drawn within the page at 320px in `account-data.browser.ts`, where words are
 * broken as they must be to fit.
 */
const LONG_NAME = "The Northwind Traders online shop and its seasonal catalogue";

/**
 * The longest label a host may hold, 63 characters in one word. Wider than a property's card in a
 * narrow window, it is broken inside itself there, as `.property-host`'s rule says: the one
 * allowance of this check, for this label alone, which may break and must still neither cut, spill
 * nor overlap anything, nor scroll the page sideways.
 */
const LONGEST_LABEL = "northwindtradersonlineshopandseasonalcatalogueforeverycustomer1";

interface State {
  readonly name: string;
  readonly path: string;
  /** What the fake backend holds, and whether the visitor is signed in. */
  readonly prepare: (context: BrowserContext) => Promise<void>;
  /** What the visitor does once the page is drawn, to reach the state. */
  readonly act?: (page: Page) => Promise<void>;
  /** What is on the page once the state has been drawn. */
  readonly ready: string;
  /** Words the state's rules let break inside themselves: none, but for LONGEST_LABEL's state. */
  readonly mayBreak?: readonly string[];
}

async function signedIn(context: BrowserContext) {
  const backend = await fakeBackend(context);
  backend.addUser();
  await backend.signIn();
  return backend;
}

/**
 * Each state of the account's pages, as the build with a backend draws it: the forms of a signed-out
 * visitor, and a signed-in visitor's profile, properties (with the longest names) and dashboard
 * (with long event paths and properties).
 */
const STATES: readonly State[] = [
  {
    name: "signing in",
    path: "/account/sign-in/",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: "idg-sign-in",
  },
  {
    name: "registering",
    path: "/account/register/",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: "idg-register",
  },
  {
    name: "setting a new password",
    path: "/account/reset/?code=reset1",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: 'idg-password-reset[mode="complete"]',
  },
  {
    name: "the profile",
    path: "/account/",
    prepare: async (context) => {
      await signedIn(context);
    },
    ready: "idg-profile",
  },
  {
    name: "the profile with a change of address waiting",
    path: "/account/",
    prepare: async (context) => {
      const backend = await signedIn(context);
      await backend.askEmailChange(
        "ada.lovelace.countess-of-lovelace@analytical-engine.example.com",
      );
    },
    ready: 'idg-profile [part="email-pending"]',
  },
  {
    name: "confirming a new address",
    path: `/account/email/?code=${"Q".repeat(43)}`,
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: ".account-email",
  },
  {
    name: "a link that is not a confirmation link",
    path: "/account/email/",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: ".account-email-result",
  },
  {
    name: "the properties",
    path: "/account/properties/",
    prepare: async (context) => {
      const backend = await signedIn(context);
      backend.addProperty({ name: LONG_NAME, domain: "shop.northwind-traders.example.com" });
      backend.addProperty({ name: "Shop", domain: "shop.example.com" });
      backend.addProperty({ name: "Blog", domain: "blog.example.com" });
    },
    ready: ".property-list",
  },
  {
    name: "a property whose host holds the longest label",
    path: "/account/properties/",
    prepare: async (context) => {
      const backend = await signedIn(context);
      backend.addProperty({ name: "Shop", domain: `${LONGEST_LABEL}.example.com` });
      backend.addProperty({ name: "Blog", domain: "blog.example.com" });
    },
    ready: ".property-list",
    mayBreak: [LONGEST_LABEL],
  },
  {
    name: "confirming a property's removal",
    path: "/account/properties/",
    prepare: async (context) => {
      const backend = await signedIn(context);
      const shop = backend.addProperty({
        name: LONG_NAME,
        domain: "shop.northwind-traders.example.com",
      });
      backend.addEvents(shop, 1234);
    },
    act: async (page) => {
      await page.locator(".property-remove-start").first().click();
      await expect(page.locator(".property-remove-count")).toContainText("1,234 events");
    },
    ready: ".property-remove",
  },
  {
    name: "the dashboard",
    path: "/dashboard/",
    prepare: async (context) => {
      const backend = await signedIn(context);
      const shop = backend.addProperty({ name: LONG_NAME, domain: "shop.example.com" });
      backend.addProperty({ name: "Blog", domain: "blog.example.com" });
      backend.addEvents(shop, 1234, (index) => ({
        path: index % 7 === 0 ? "/docs/getting-started/" : `/pricing/${String(index)}`,
        properties: index % 5 === 0 ? { plan: "enterprise", seats: 1234567 } : null,
      }));
    },
    ready: "idg-event-table tbody tr",
  },
];

/** Declines analytics, so the banner at the bottom of the window is not drawn over the page. */
async function declined(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem(
        "idg.tracking.consent.v1",
        JSON.stringify({ state: "denied", version: 1, decidedAt: Date.now() }),
      );
    } catch {
      // A page without storage asks again; the banner is checked on its own below.
    }
  });
}

/**
 * What does not fit the page at each width: sideways scroll, cut, spilled, broken or overlapping.
 * A word of `mayBreak` broken is not a problem; where it broke is added to `allowances`.
 */
async function misfitsAtEveryWidth(
  page: Page,
  where: (width: number) => string,
  mayBreak: readonly string[] = [],
  allowances: string[] = [],
): Promise<string[]> {
  const problems: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const at = where(width);
    const sideways = await sidewaysScroll(page);
    if (sideways > 0) problems.push(`${at}: scrolls ${String(sideways)}px sideways`);
    // idg-event-table breaks a long word of an event where it has to, in its cell, so a cell
    // never widens the table: its words are not counted, everything else is.
    const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
      page,
      undefined,
      "idg-event-table",
    );
    for (const word of brokenWords) {
      if (mayBreak.some((allowed) => word.startsWith(`${allowed} (in `))) allowances.push(at);
      else problems.push(`${at}: "${word}" broken`);
    }
    for (const what of cut) problems.push(`${at}: ${what} cut`);
    for (const what of spilled) problems.push(`${at}: ${what} spilled`);
    for (const pair of overlapping) problems.push(`${at}: ${pair} overlap`);
  }
  return problems;
}

// Each state with each design, a different layout for each design and from state to state, the
// UX mode, theme and scheme turning with them, in each engine: so each state meets each design,
// each layout and each UX mode, at 320 to 1920px.
test.use({ baseURL: BACKEND_SITE });

for (const engine of ENGINES) {
  STATES.forEach((state, stateIndex) => {
    DESIGNS.forEach((design, designIndex) => {
      const layoutIndex = (designIndex + stateIndex) % LAYOUTS.length;
      const layout = LAYOUTS[layoutIndex] ?? "top-bar";
      test(
        `${state.name}${engine.name} in ${design} with ${layout} fits every UX mode at ${WIDTHS.join(", ")}px: no sideways scroll, nothing cut or spilled, no word broken, no controls over each other`,
        { tag: accountFitTag(engine.key) },
        async ({ page, context }) => {
          test.setTimeout(90_000);
          await state.prepare(context);
          await declined(page);
          const problems: string[] = [];
          const allowances: string[] = [];
          for (const [uxIndex, ux] of UX_MODES.entries()) {
            const turn = designIndex + layoutIndex + uxIndex;
            const theme = THEMES[turn % THEMES.length] ?? "aurora";
            const scheme = turn % 2 === 0 ? "light" : "dark";
            const join = state.path.includes("?") ? "&" : "?";
            await page.setViewportSize({ width: 320, height: 900 });
            await page.goto(
              `${BACKEND_SITE}${state.path}${join}idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}`,
            );
            await hydrated(page, "site-account-page");
            const where = (width: number, phase: string) =>
              `${theme}/${ux}/${scheme} at ${String(width)}px${phase}`;
            // A state reached by acting on a page is checked as it was drawn too, so what it opens
            // from (the list a removal is confirmed in) meets the same designs and layouts.
            const stripped = async () => {
              await expect(
                page.locator("idg-consent-banner").getByRole("button", { name: "Decline" }),
              ).toHaveCount(0);
              return engine.strip === undefined ? 1 : engine.strip(page);
            };
            if (state.act !== undefined) {
              await drawn(page);
              expect(await stripped(), `${engine.name} taken out`).toBeGreaterThan(0);
              problems.push(
                ...(await misfitsAtEveryWidth(
                  page,
                  (w) => where(w, ", before acting"),
                  state.mayBreak,
                )),
              );
              await page.setViewportSize({ width: 320, height: 900 });
              await state.act(page);
            }
            await expect(page.locator(state.ready).first()).toBeVisible({ timeout: 10_000 });
            await drawn(page);
            // What acting drew is taken out of too; the page's own rules were already.
            const taken = await stripped();
            if (state.act === undefined)
              expect(taken, `${engine.name} taken out`).toBeGreaterThan(0);
            problems.push(
              ...(await misfitsAtEveryWidth(page, (w) => where(w, ""), state.mayBreak, allowances)),
            );
          }
          expect(problems).toEqual([]);
          // The allowance is the CSS's doing, not a word the fixture never breaks: at 320px the
          // longest label is wider than any card.
          if (state.mayBreak !== undefined)
            expect(allowances.some((at) => at.includes(" at 320px"))).toBe(true);
        },
      );
    });
  });

  // The consent banner itself, over the page in every design, in its own layout for each.
  DESIGNS.forEach((design, designIndex) => {
    const layout = LAYOUTS[designIndex % LAYOUTS.length] ?? "top-bar";
    test(
      `the consent banner${engine.name} in ${design} with ${layout} fits every UX mode at ${WIDTHS.join(", ")}px`,
      { tag: accountFitTag(engine.key) },
      async ({ page, context }) => {
        test.setTimeout(90_000);
        await fakeBackend(context);
        const problems: string[] = [];
        for (const [uxIndex, ux] of UX_MODES.entries()) {
          const theme = THEMES[(designIndex + uxIndex) % THEMES.length] ?? "aurora";
          await page.setViewportSize({ width: 320, height: 900 });
          await page.goto(
            `${BACKEND_SITE}/docs/?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}`,
          );
          await hydrated(page, "site-content-page");
          await expect(
            page.locator("idg-consent-banner").getByRole("button", { name: "Decline" }),
          ).toBeVisible();
          if (engine.strip) {
            expect(await engine.strip(page), `${engine.name} taken out`).toBeGreaterThan(0);
          }
          for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 900 });
            await settled(page);
            const where = `${theme}/${ux} at ${String(width)}px`;
            const sideways = await sidewaysScroll(page);
            if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
            const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
              page,
              "idg-consent-banner",
            );
            for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
            for (const what of cut) problems.push(`${where}: ${what} cut`);
            for (const what of spilled) problems.push(`${where}: ${what} spilled`);
            for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
          }
        }
        expect(problems).toEqual([]);
      },
    );
  });
}
