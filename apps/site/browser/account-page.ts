import type { Page } from "@playwright/test";
import { expect } from "./fixtures";
import { hydrated } from "./pages";

/** A field of one of the library's forms on the page, by its name. */
export function field(page: Page, name: string) {
  return page.locator(`idg-input[name="${name}"] input`);
}

/** Opens one of the account's pages and waits for it to hydrate. */
export async function openAccount(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await hydrated(page, "site-account-page");
}

/** Waits for the page to be at `path`, with its query, once any redirect is done. */
export async function landsOn(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL((url) => `${url.pathname}${url.search}` === path, {
    timeout: 10_000,
  });
  await hydrated(page, "site-account-page");
}

/**
 * Waits for a state to be drawn whole: nothing still loading behind a skeleton, every element of
 * the library hydrated, in the page and in their shadow trees, and three frames after, in which
 * a field names its control and the elements draw what that changed.
 */
export async function drawn(page: Page): Promise<void> {
  await expect(page.locator("idg-skeleton")).toHaveCount(0, { timeout: 10_000 });
  await page.waitForFunction(() => {
    const roots: (Document | ShadowRoot)[] = [document];
    for (const root of roots) {
      for (const element of root.querySelectorAll("*")) {
        const library = element.localName.startsWith("idg-");
        if (library && !element.classList.contains("hydrated")) return false;
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }
    }
    return true;
  });
  await page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  });
}

/** Signs in through the sign-in form, as a visitor would. */
export async function signInThroughForm(
  page: Page,
  user: { readonly email: string; readonly password: string },
): Promise<void> {
  await field(page, "identifier").fill(user.email);
  await field(page, "password").fill(user.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** The account's link in the shell's actions. */
export function accountLink(page: Page) {
  return page.locator("site-account-link").getByRole("link");
}

/** Expects the account's link to say `name` and go to `href`. */
export async function expectAccountLink(page: Page, name: string, href: string): Promise<void> {
  await expect(accountLink(page)).toHaveAccessibleName(name, { timeout: 10_000 });
  await expect(accountLink(page)).toHaveAttribute("href", href);
}

/** Everything the page keeps in its storage, as text, which no password or token may be in. */
export function storedText(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie]),
  );
}
