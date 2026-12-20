import type { BrowserContext, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./accessibility";
import { ADA, BACKEND_SITE, fakeBackend } from "./backend";
import { drawn, field, openAccount, signInThroughForm } from "./account-page";
import { expect, test } from "./fixtures";
import { LAYOUTS } from "./pages";

// Every state of the account's pages, in the build with a backend, passes axe in each layout: the
// forms empty and with their errors, the notices, the signed-in pages with their data, their
// failures and their empty states, and the consent banner.

test.use({ baseURL: BACKEND_SITE });

interface State {
  readonly name: string;
  readonly path: string;
  readonly prepare: (context: BrowserContext) => Promise<void>;
  /** What the visitor does on the page, and what shows once it is drawn. */
  readonly act?: (page: Page) => Promise<void>;
  readonly ready: string;
  /** Whether the consent banner is left showing. */
  readonly banner?: boolean;
}

async function signedIn(context: BrowserContext) {
  const backend = await fakeBackend(context);
  backend.addUser();
  await backend.signIn();
  return backend;
}

async function withData(context: BrowserContext) {
  const backend = await signedIn(context);
  const shop = backend.addProperty({ name: "Shop", domain: "shop.example.com" });
  backend.addProperty({ name: "Blog", domain: "blog.example.com" });
  backend.addEvents(shop, 30, (index) => ({
    properties: index % 4 === 0 ? { plan: "pro", seats: 3 } : null,
  }));
  return backend;
}

const STATES: readonly State[] = [
  {
    name: "signing in, with the consent banner",
    path: "/account/sign-in/",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: "idg-sign-in",
    banner: true,
  },
  {
    name: "signing in, refused",
    path: "/account/sign-in/",
    prepare: async (context) => {
      (await fakeBackend(context)).addUser();
    },
    act: async (page) => {
      await signInThroughForm(page, { email: ADA.email, password: "not the password" });
    },
    ready: "idg-sign-in idg-alert",
  },
  {
    name: "asking for the confirmation link again",
    path: "/account/sign-in/",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    act: async (page) => {
      const resend = page.locator(".account-resend");
      await resend.getByText("Never got the email that confirms your account?").click();
      await resend.getByLabel("Email").fill("nobody@example.com");
      await resend.getByRole("button", { name: "Send the link again" }).click();
    },
    ready: ".account-resend p:not(:empty)",
  },
  {
    name: "registering, with errors",
    path: "/account/register/",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    act: async (page) => {
      await field(page, "email").fill("not an address");
      await page.getByRole("button", { name: "Create account" }).click();
    },
    ready: "idg-register idg-alert",
  },
  {
    name: "a link that is not a reset link",
    path: "/account/reset/?code=%3Cb%3E",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: ".account-form > idg-alert",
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
    name: "confirming a new address",
    path: `/account/email/?code=${"Q".repeat(43)}`,
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: ".account-email",
  },
  {
    name: "a confirmation refused",
    path: `/account/email/?code=${"Q".repeat(43)}`,
    prepare: async (context) => {
      await fakeBackend(context);
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Confirm the new address" }).click();
    },
    ready: ".account-email-result",
  },
  {
    name: "a link that is not a confirmation link",
    path: "/account/email/?code=%3Cb%3E",
    prepare: async (context) => {
      await fakeBackend(context);
    },
    ready: ".account-email-result",
  },
  {
    name: "the server out of reach",
    path: "/account/",
    prepare: async (context) => {
      const backend = await signedIn(context);
      backend.respond("POST", /^\/api\/auth\/refresh$/, "abort", true);
    },
    ready: ".account-notice",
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
    name: "the profile's change of address, with errors",
    path: "/account/",
    prepare: async (context) => {
      await signedIn(context);
    },
    act: async (page) => {
      const form = page.locator("idg-profile").locator('form[part="email"]');
      await form.getByRole("button", { name: "Send a confirmation link" }).click();
    },
    ready: 'idg-profile form[part="email"] .error-text',
  },
  {
    name: "the profile with a change of address waiting",
    path: "/account/",
    prepare: async (context) => {
      const backend = await signedIn(context);
      await backend.askEmailChange("ada.new@example.com");
    },
    ready: 'idg-profile [part="email-pending"]',
  },
  {
    name: "no properties",
    path: "/account/properties/",
    prepare: async (context) => {
      await signedIn(context);
    },
    ready: ".account-empty",
  },
  {
    name: "the properties",
    path: "/account/properties/",
    prepare: async (context) => {
      await withData(context);
    },
    ready: ".property-list",
  },
  {
    name: "the dashboard",
    path: "/dashboard/",
    prepare: async (context) => {
      await withData(context);
    },
    ready: "idg-event-table tbody tr",
  },
  {
    name: "confirming a property's removal, its events counted",
    path: "/account/properties/",
    prepare: async (context) => {
      await withData(context);
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Remove Shop" }).click();
    },
    ready: ".property-remove-count:has-text('30 events')",
  },
  {
    name: "the dashboard's figures refused",
    path: "/dashboard/",
    prepare: async (context) => {
      const backend = await withData(context);
      backend.respond("GET", /\/summary$/, { status: 500, body: { data: null } }, true);
      backend.respond("GET", /^\/api\/events$/, "abort", true);
    },
    ready: ".dashboard-section .account-notice",
  },
];

STATES.forEach((state, stateIndex) => {
  test(`${state.name} passes axe in every layout @account-axe`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await state.prepare(context);
    if (state.banner !== true) {
      await page.addInitScript(() => {
        localStorage.setItem(
          "idg.tracking.consent.v1",
          JSON.stringify({ state: "denied", version: 1, decidedAt: 1 }),
        );
      });
    }
    for (const [index, layout] of LAYOUTS.entries()) {
      const scheme = (index + stateIndex) % 2 === 0 ? "light" : "dark";
      const join = state.path.includes("?") ? "&" : "?";
      await openAccount(page, `${state.path}${join}idg-layout=${layout}&idg-scheme=${scheme}`);
      await state.act?.(page);
      await expect(page.locator(state.ready).first()).toBeVisible({ timeout: 10_000 });
      await drawn(page);
      if (state.banner === true) {
        await expect(
          page.locator("idg-consent-banner").getByRole("button", { name: "Decline" }),
        ).toBeVisible();
      }
      await expectNoAxeViolations(page);
    }
  });
});
