import type { Page } from "@playwright/test";
import { field } from "./account-page";
import { expect } from "./fixtures";
import { hydrated } from "./pages";

export const DEMO_PATH = "/sandbox/identity/";

/** The demo account every run starts with, as the page lists it. */
export const DEMO = {
  username: "demo",
  email: "demo@example.test",
  password: "demo-password-1",
} as const;

/** Opens the demo and waits until its forms are drawn, which is when the client knows nobody is signed in. */
export async function openDemo(page: Page, query = ""): Promise<void> {
  await page.goto(`${DEMO_PATH}${query}`);
  await hydrated(page, "site-identity-demo-page");
  await expect(page.locator("idg-sign-in")).toBeVisible({ timeout: 10_000 });
}

export async function signInAs(
  page: Page,
  user: { readonly email: string; readonly password: string },
): Promise<void> {
  await field(page, "identifier").fill(user.email);
  await field(page, "password").fill(user.password);
  await page.locator("idg-sign-in").getByRole("button", { name: "Sign in", exact: true }).click();
}

const FORM_ELEMENTS = {
  "Sign in": "idg-sign-in",
  Register: "idg-register",
  "Reset password": "idg-password-reset",
} as const;

/**
 * Chooses one of the three forms the demo shows while nobody is signed in, and waits until its
 * element has loaded and hydrated: the first time a form is drawn its code is fetched, and a field
 * filled before that is cleared when the element takes over.
 */
export async function chooseForm(page: Page, name: keyof typeof FORM_ELEMENTS) {
  await page.locator(".demo-choice").getByRole("button", { name }).click();
  await expect(page.locator(FORM_ELEMENTS[name])).toHaveClass(/hydrated/);
}

/** The requests the page lists, as `METHOD route status`. */
export function listedRequests(page: Page): Promise<string[]> {
  return page
    .locator(".demo-log li")
    .evaluateAll((items) => items.map((item) => item.textContent.replace(/\s+/g, " ").trim()));
}

/** The mails the page lists, each as the text of its row. */
export function listedMails(page: Page): Promise<string[]> {
  return page
    .locator(".demo-mail")
    .evaluateAll((items) => items.map((item) => item.textContent.replace(/\s+/g, " ").trim()));
}

/** Asks for a reset code for `email`, which leaves a mail in the list and the hint under the form. */
export async function askForCode(page: Page, email: string): Promise<void> {
  await chooseForm(page, "Reset password");
  await field(page, "email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.locator(".demo-mail").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "I have the code" })).toBeVisible();
}

/** Signs in as the demo account, then has another device sign in, so the session list has two. */
export async function signInWithAnotherDevice(page: Page): Promise<void> {
  await chooseForm(page, "Sign in");
  await signInAs(page, DEMO);
  await expect(page.locator("idg-profile")).toBeVisible();
  await page.getByRole("button", { name: "Sign in on another device" }).click();
  await expect(
    page.locator("bdi.session-device-name", { hasText: "Safari on iPhone" }),
  ).toBeVisible();
}

/**
 * Sets the text size as a reader does in the browser's settings, by the default font size, which is
 * how this repository defines 200% text (`packages/components/browser/text-size.ts`), and not on
 * the page's root element. It lasts until the page navigates, so it is set after the page is open.
 */
export async function setBrowserTextSize(page: Page, percent: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Page.setFontSizes", {
    fontSizes: {
      standard: Math.round((16 * percent) / 100),
      fixed: Math.round((13 * percent) / 100),
    },
  });
  await session.detach();
}
