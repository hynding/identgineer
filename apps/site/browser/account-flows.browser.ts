import { ADA, BACKEND_SITE, PASSWORD, fakeBackend } from "./backend";
import {
  expectAccountLink,
  field,
  landsOn,
  openAccount,
  signInThroughForm,
  storedText,
} from "./account-page";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";
import { watchPage } from "./watch-page";

// The account's flows in the build with a backend, each against the identity package's fake of the
// CMS: signing in, registering, resetting a password, the profile and signing out, and what the
// signed-in and signed-out pages do with a visitor who should not be on them.

test.use({ baseURL: BACKEND_SITE });

/** Holds the site's script chunk that holds `text` until the returned function is called. */
async function holdChunkWith(page: Page, text: string): Promise<() => void> {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/build\/[^/]+\.js$/, async (route) => {
    const response = await route.fetch();
    if ((await response.text()).includes(text)) await gate;
    await route.fulfill({ response });
  });
  return release;
}
test.describe.configure({ timeout: 60_000 });

const NEW_PASSWORD = "a brand new passphrase";

test.describe("signing in @account-flows", () => {
  test("signs in, goes to the account, and keeps neither the password nor a token where script can read it", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await openAccount(page, "/account/sign-in/");
    await expectAccountLink(page, "Sign in", "/account/sign-in/");
    await expect(field(page, "identifier")).toHaveAttribute("autocomplete", "username webauthn");
    await expect(field(page, "password")).toHaveAttribute("autocomplete", "current-password");
    await signInThroughForm(page, ADA);
    await landsOn(page, "/account/");
    await expect(page.locator(".account-facts")).toHaveText(/Usernameada\s*Emailada@example\.com/);
    await expectAccountLink(page, "Account", "/account/");
    expect(backend.identity.restorableUser()).toBe(ADA.email);
    const stored = await storedText(page);
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(backend.identity.refreshCookie() ?? "no cookie");
  });

  test("goes on to the page it was sent from when that is one of the site's", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await openAccount(page, "/account/sign-in/?next=%2Fdashboard%2F");
    await signInThroughForm(page, ADA);
    await landsOn(page, "/dashboard/");
  });

  for (const next of [
    "//evil.example/",
    "/\\evil.example/",
    "https://evil.example/",
    "javascript:alert(1)",
    "%2F%2Fevil.example",
    "/account/sign-in/",
    "/docs/../../evil",
  ]) {
    test(`goes to the account, never to ${next}`, async ({ page, context }) => {
      const backend = await fakeBackend(context);
      backend.addUser();
      await openAccount(page, `/account/sign-in/?next=${encodeURIComponent(next)}`);
      await signInThroughForm(page, ADA);
      await landsOn(page, "/account/");
    });
  }

  test("says the same of a wrong password and of an account that does not exist, and sends one request for two clicks", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await openAccount(page, "/account/sign-in/");
    const error = page.locator("idg-sign-in").locator('idg-alert[part="error"]');
    const submit = page.getByRole("button", { name: "Sign in", exact: true });
    const signIns = () =>
      backend.requests.filter((request) => request.path === "/api/auth/local").length;
    const answered = async (count: number) => {
      await expect.poll(signIns).toBe(count);
      await expect(page.locator("idg-sign-in idg-button.submit")).not.toHaveAttribute("loading");
      // Each attempt draws a new alert, whose message is not shown (and has no inner text) until
      // the alert has drawn the slot it goes in.
      await expect(
        error.getByText("The email, username or password is not correct."),
      ).toBeVisible();
    };
    await signInThroughForm(page, { email: ADA.email, password: "not the password" });
    await answered(1);
    const wrongPassword = await error.innerText();
    await signInThroughForm(page, { email: "nobody@example.com", password: "not the password" });
    await answered(2);
    await expect(error).toHaveText(wrongPassword, { useInnerText: true });
    const gate = backend.gate();
    backend.respond("POST", /^\/api\/auth\/local$/, {
      after: gate.after,
      then: {
        status: 400,
        body: {
          data: null,
          error: {
            status: 400,
            name: "ValidationError",
            message: "Invalid identifier or password",
            details: {},
          },
        },
      },
    });
    await field(page, "password").fill("still not it");
    await submit.click();
    await expect(page.locator("idg-sign-in idg-button.submit")).toHaveAttribute("loading");
    await submit.click({ force: true });
    await field(page, "password").press("Enter");
    gate.release();
    await answered(3);
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(signIns()).toBe(3);
    await expect(page).toHaveURL(`${BACKEND_SITE}/account/sign-in/`);
  });
});

test.describe("the pages for a signed-in or a signed-out visitor @account-flows", () => {
  test("send a signed-out visitor to sign in, and back to the page once signed in", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await page.goto("/account/");
    await landsOn(page, "/account/sign-in/");
    for (const [path, next] of [
      ["/account/properties/", "%2Faccount%2Fproperties%2F"],
      ["/dashboard/", "%2Fdashboard%2F"],
    ] as const) {
      await page.goto(path);
      await landsOn(page, `/account/sign-in/?next=${next}`);
    }
    await signInThroughForm(page, ADA);
    await landsOn(page, "/dashboard/");
  });

  test("send a signed-in visitor from signing in and registering to the account", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    for (const path of ["/account/sign-in/", "/account/register/"]) {
      await page.goto(path);
      await landsOn(page, "/account/");
    }
    await page.goto("/account/sign-in/?next=%2Faccount%2Fproperties%2F");
    await landsOn(page, "/account/properties/");
  });

  test("leave the page they send a visitor away from out of the history, so Back does not return there", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await page.goto("/docs/");
    await hydrated(page, "site-content-page");
    await page.goto("/account/");
    await landsOn(page, "/account/sign-in/");
    await page.goBack();
    await expect(page).toHaveURL(`${BACKEND_SITE}/docs/`);
    await backend.signIn();
    await page.goto("/account/sign-in/");
    await landsOn(page, "/account/");
    await page.goBack();
    await expect(page).toHaveURL(`${BACKEND_SITE}/docs/`);
  });

  test("say the server could not be reached, and try again when asked", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    backend.respond("POST", /^\/api\/auth\/refresh$/, "abort");
    await openAccount(page, "/account/");
    const notice = page.locator(".account-notice");
    await expect(notice).toContainText("The server could not be reached");
    await expect(page).toHaveURL(`${BACKEND_SITE}/account/`);
    await notice.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".account-facts")).toContainText("ada@example.com");
  });
});

test.describe("registering @account-flows", () => {
  test("creates the account and signs it in, and asks for a sign-in that keeps the session on every page", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    await openAccount(page, "/account/register/");
    await expect(field(page, "password")).toHaveAttribute("autocomplete", "new-password");
    await field(page, "username").fill("grace");
    await field(page, "email").fill("grace@example.com");
    await field(page, "password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    const notice = page.locator(".account-notice");
    await expect(notice).toContainText("Your account is ready");
    await expect(notice).toContainText("You are signed in on this page only.");
    await expect(page).toHaveURL(`${BACKEND_SITE}/account/register/`);
    await expectAccountLink(page, "Account", "/account/");
    expect(backend.identity.findUser("grace@example.com")).toBeDefined();
    expect(await storedText(page)).not.toContain(PASSWORD);
    await notice.getByRole("link", { name: "Sign in" }).click();
    await landsOn(page, "/account/sign-in/");
    await signInThroughForm(page, { email: "grace@example.com", password: PASSWORD });
    await landsOn(page, "/account/");
    await expect(page.locator(".account-facts")).toContainText("grace@example.com");
  });
});

test.describe("resetting a password @account-flows", () => {
  test("asks for a link and says the same whether the account exists or not", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    const said: string[] = [];
    for (const email of [ADA.email, "nobody@example.com"]) {
      await openAccount(page, "/account/reset/");
      await field(page, "email").fill(email);
      await page.getByRole("button", { name: "Send reset link" }).click();
      await expect(
        page
          .locator('idg-password-reset[mode="request"]')
          .getByText(
            "If an account uses this address, we have sent it a link to reset the password.",
          ),
      ).toBeVisible({ timeout: 10_000 });
      said.push(await page.locator('idg-password-reset[mode="request"]').innerText());
    }
    expect(said[0]).toBe(said[1]);
    expect(backend.identity.findUser(ADA.email)?.resetCode).toMatch(/^reset\d+$/);
  });

  test("takes the code out of the address at once, sets the new password, and signs in with it", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.identity.fetch(`${backend.identity.baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADA.email }),
    });
    const code = backend.identity.findUser(ADA.email)?.resetCode ?? "";
    await openAccount(page, `/account/reset/?code=${code}`);
    expect(new URL(page.url()).search).toBe("");
    expect(await page.evaluate(() => location.href)).not.toContain(code);
    await field(page, "password").fill(NEW_PASSWORD);
    await field(page, "passwordConfirmation").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.locator('idg-password-reset[mode="complete"]')).toContainText(
      "Your password is changed and you are signed in.",
    );
    const notice = page.locator(".account-notice");
    await expect(notice).toContainText("You are signed in on this page only.");
    expect(await storedText(page)).not.toContain(NEW_PASSWORD);
    expect(backend.identity.findUser(ADA.email)?.password).toBe(NEW_PASSWORD);
    await notice.getByRole("link", { name: "Sign in" }).click();
    await landsOn(page, "/account/sign-in/");
    await signInThroughForm(page, { email: ADA.email, password: NEW_PASSWORD });
    await landsOn(page, "/account/");
  });

  for (const search of ["?code=%3Cscript%3E", "?code=a&code=b", "?code="]) {
    test(`says a link with ${search} is not a reset link, and takes it out of the address`, async ({
      page,
      context,
    }) => {
      await fakeBackend(context);
      await openAccount(page, `/account/reset/${search}`);
      expect(new URL(page.url()).search).toBe("");
      await expect(page.locator(".account-form > idg-alert")).toContainText(
        "This link is not a reset link",
      );
      await expect(page.getByRole("button", { name: "Send reset link" })).toBeVisible();
    });
  }
});

test.describe("asking for the confirmation link again @account-flows", () => {
  test("is offered to everyone who signs in, and says the same whether an account waits at the address or not", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.identity.addUser({ ...ADA, confirmed: false });
    const said: string[] = [];
    for (const email of [ADA.email, "nobody@example.com"]) {
      await openAccount(page, "/account/sign-in/");
      const resend = page.locator(".account-resend");
      await resend.getByText("Never got the email that confirms your account?").click();
      await resend.getByLabel("Email").fill(email);
      await resend.getByRole("button", { name: "Send the link again" }).click();
      const status = resend.getByRole("status");
      await expect(status).toHaveText(
        "If an account at this address waits for confirmation, a new link is on its way.",
      );
      said.push(await resend.innerText());
    }
    expect(said[0]).toBe(said[1]);
    expect(backend.identity.findUser(ADA.email)?.confirmationCode).toMatch(/^confirm\d+$/);
  });

  test("asks for an address that is one, and sends nothing without it", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    const before = backend.identity.requests.length;
    await openAccount(page, "/account/sign-in/");
    const resend = page.locator(".account-resend");
    await resend.getByText("Never got the email that confirms your account?").click();
    await resend.getByLabel("Email").fill("not an address");
    await resend.getByRole("button", { name: "Send the link again" }).click();
    await expect(resend).toContainText("Enter an email address, such as name@example.com.");
    await expect(resend.getByLabel("Email")).toBeFocused();
    expect(
      backend.identity.requests
        .slice(before)
        .filter((request) => request.path.includes("confirmation")),
    ).toEqual([]);
  });
});

test.describe("changing the address @account-flows", () => {
  const NEW_EMAIL = "ada.new@example.com";

  /** Asks for the change from the profile, signed in, and gives the code the link carries. */
  async function askForChange(page: Page, backend: Awaited<ReturnType<typeof fakeBackend>>) {
    backend.addUser();
    await backend.signIn();
    await openAccount(page, "/account/");
    const form = page.locator("idg-profile").locator('form[part="email"]');
    await form.getByLabel("New email address").fill(NEW_EMAIL);
    await form.getByLabel("Current password").fill(PASSWORD);
    await form.getByRole("button", { name: "Send a confirmation link" }).click();
    await expect(page.locator("idg-profile").locator('[part="email-pending"]')).toContainText(
      NEW_EMAIL,
    );
    expect(backend.identity.findUser(ADA.email)).toBeDefined();
    return backend.identity.emailChangeCode(NEW_EMAIL) ?? "";
  }

  test("asks from the profile, confirms from the link with the code taken out of the address, and the new address signs in", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    const code = await askForChange(page, backend);
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await openAccount(page, `/account/email/?code=${code}`);
    expect(new URL(page.url()).search).toBe("");
    expect(await page.evaluate(() => location.href)).not.toContain(code);
    expect(backend.identity.findUser(ADA.email)).toBeDefined();
    await page.getByRole("button", { name: "Confirm the new address" }).click();
    const result = page.locator(".account-email-result");
    await expect(result).toContainText(`The account's address is now ${NEW_EMAIL}.`);
    await expect(result).toBeFocused();
    expect(backend.identity.findUser(NEW_EMAIL)).toBeDefined();
    expect(backend.identity.activeSessionCount(NEW_EMAIL)).toBe(0);
    await expectAccountLink(page, "Sign in", "/account/sign-in/");
    await result.getByRole("link", { name: "Sign in" }).click();
    await landsOn(page, "/account/sign-in/");
    await signInThroughForm(page, { email: NEW_EMAIL, password: PASSWORD });
    await landsOn(page, "/account/");
  });

  test("shows it in the account's other tab at once, which is signed out once it is confirmed", async ({
    page,
    context,
    baseURL,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    await openAccount(page, "/account/");
    await expect(page.locator("idg-profile").locator('[part="email-current"]')).toBeVisible();
    const other = await context.newPage();
    const otherProblems = await watchPage(other, baseURL ?? "http://invalid");
    await openAccount(other, "/account/");
    const form = other.locator("idg-profile").locator('form[part="email"]');
    await form.getByLabel("New email address").fill(NEW_EMAIL);
    await form.getByLabel("Current password").fill(PASSWORD);
    await form.getByRole("button", { name: "Send a confirmation link" }).click();
    await expect(page.locator("idg-profile").locator('[part="email-pending"]')).toContainText(
      NEW_EMAIL,
    );
    const code = backend.identity.emailChangeCode(NEW_EMAIL) ?? "";
    await openAccount(other, `/account/email/?code=${code}`);
    await other.getByRole("button", { name: "Confirm the new address" }).click();
    await expect(other.locator(".account-email-result")).toContainText(
      `The account's address is now ${NEW_EMAIL}.`,
    );
    // The first tab hears of it, asks, and finds its session ended.
    await expect(page).toHaveURL((url) => url.pathname === "/account/sign-in/", {
      timeout: 10_000,
    });
    await other.close();
    expect(otherProblems).toEqual([]);
  });

  test("refuses a link used already, and changes nothing more", async ({ page, context }) => {
    const backend = await fakeBackend(context);
    const code = await askForChange(page, backend);
    for (const said of [
      `The account's address is now ${NEW_EMAIL}.`,
      "This link is not valid, or has expired",
    ]) {
      await openAccount(page, `/account/email/?code=${code}`);
      await page.getByRole("button", { name: "Confirm the new address" }).click();
      await expect(page.locator(".account-email-result")).toContainText(said);
    }
    await expect(page.locator(".account-email-result").getByRole("link")).toHaveAttribute(
      "href",
      "/account/",
    );
  });

  for (const search of ["", "?code=%3Cb%3Ex%3C%2Fb%3E", "?code=a&code=b", "?code=short"]) {
    test(`says a link with "${search}" is not a confirmation link, sends nothing, and writes none of it in the page`, async ({
      page,
      context,
    }) => {
      const backend = await fakeBackend(context);
      const before = backend.identity.requests.length;
      await openAccount(page, `/account/email/${search}`);
      expect(new URL(page.url()).search).toBe("");
      await expect(page.locator(".account-email-result")).toContainText(
        "This link is not a link to confirm an address",
      );
      await expect(page.getByRole("button", { name: "Confirm the new address" })).toHaveCount(0);
      expect(await page.locator("b").count()).toBe(0);
      expect(
        backend.identity.requests
          .slice(before)
          .filter((request) => request.path.includes("email-change")),
      ).toEqual([]);
    });
  }
});

test.describe("the profile and signing out @account-flows", () => {
  test("signs out here and on the server, and goes to sign in", async ({ page, context }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    await openAccount(page, "/account/");
    await expect(page.locator("idg-profile")).toBeVisible();
    await expect(page.locator(".account-pages a[aria-current='page']")).toHaveText("Account");
    await page.locator(".account-card").getByRole("button", { name: "Sign out" }).click();
    await landsOn(page, "/account/sign-in/");
    await expectAccountLink(page, "Sign in", "/account/sign-in/");
    expect(backend.identity.activeSessionCount(ADA.email)).toBe(0);
  });

  test("deletes the account with its password, after saying what goes with it, and goes to sign in", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    await openAccount(page, "/account/");
    const form = page.locator("idg-profile").locator('form[part="delete"]');
    await expect(form.locator('[part="delete-statement"]')).toContainText(
      "your properties with their settings, ingest keys, events and the consent their visitors gave",
    );
    await form.getByLabel("Current password").fill("not the password");
    await form.getByRole("button", { name: "Delete the account for good" }).click();
    await expect(form).toContainText("The current password is not correct.");
    expect(backend.identity.activeSessionCount(ADA.email)).toBe(1);
    await form.getByLabel("Current password").fill(PASSWORD);
    await form.getByRole("button", { name: "Delete the account for good" }).click();
    await landsOn(page, "/account/sign-in/");
    expect(backend.identity.activeSessionCount(ADA.email)).toBe(0);
    await signInThroughForm(page, ADA);
    await expect(page.locator("idg-sign-in")).toContainText("not correct");
  });

  test("sends one sign-out, and no second lookup of the session, for clicks that come before the page has drawn the first", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    // The identity client's operations the account page alone uses come in a chunk of their own,
    // fetched on first use: held here, the profile's look-up of a pending change of address is sent
    // after the page has drawn, as a slow network sends it.
    const releaseChunk = await holdChunkWith(page, "/api/email-changes?fields");
    await openAccount(page, "/account/");
    await expect(page.locator("idg-profile")).toBeVisible();
    const release = backend.identity.holdNext("POST", "/api/auth/logout");
    const sent = () => backend.requests.map((request) => `${request.method} ${request.path}`);
    const before = sent().length;
    // Its answer comes only once the sign-out has begun.
    const answer = backend.identity.holdNext("GET", "/api/email-changes");
    releaseChunk();
    await expect.poll(() => sent().slice(before)).toEqual(["GET /api/email-changes"]);
    let left: number | undefined;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame() && left === undefined) left = sent().length;
    });
    await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>(".account-card idg-button");
      for (let click = 0; click < 3; click += 1) button?.click();
    });
    await expect.poll(() => sent().filter((request) => request.endsWith("/logout")).length).toBe(1);
    answer();
    await expect(page.locator("idg-profile").locator("idg-alert")).toHaveCount(0);
    release();
    await landsOn(page, "/account/sign-in/");
    // The look-up the page asked for as it drew may be sent after it has drawn, and so before the
    // sign-out, never after it; from the first click on, one sign-out and one look-up of the session.
    expect(sent().slice(before, left)).toEqual([
      "GET /api/email-changes",
      "POST /api/auth/logout",
      "POST /api/auth/refresh",
    ]);
  });

  test("sends no look-up of a pending change whose code comes only once the sign-out has begun, and shows nothing of it", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const releaseChunk = await holdChunkWith(page, "/api/email-changes?fields");
    await openAccount(page, "/account/");
    await expect(page.locator("idg-profile")).toBeVisible();
    const release = backend.identity.holdNext("POST", "/api/auth/logout");
    const sent = () => backend.requests.map((request) => `${request.method} ${request.path}`);
    const before = sent().length;
    let left: number | undefined;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame() && left === undefined) left = sent().length;
    });
    await page.locator(".account-card").getByRole("button", { name: "Sign out" }).click();
    await expect.poll(() => sent().slice(before)).toEqual(["POST /api/auth/logout"]);
    releaseChunk();
    await expect(page.locator("idg-profile").locator("idg-alert")).toHaveCount(0);
    release();
    await landsOn(page, "/account/sign-in/");
    await expect(page.locator("idg-sign-in")).toBeVisible();
    expect(sent().filter((request) => request.includes("email-changes"))).toEqual([]);
    expect(sent().slice(before, left)).toEqual(["POST /api/auth/logout", "POST /api/auth/refresh"]);
    expect(errors).toEqual([]);
  });

  test("says when the server could not be told, and that the session may stay active there", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    await openAccount(page, "/account/");
    backend.respond("POST", /^\/api\/auth\/logout$/, "abort");
    await page.locator(".account-card").getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator(".account-notice")).toContainText(
      "Signed out here, not on the server",
    );
    await expect(page).toHaveURL(`${BACKEND_SITE}/account/`);
    await expect(page.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      "/account/sign-in/",
    );
  });

  test("goes to sign in, and back, when the session has ended on the server", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    backend.addProperty({ name: "Shop", domain: "shop.example.com" });
    await backend.signIn();
    await openAccount(page, "/dashboard/");
    await expect(page.locator("idg-stat").first()).toBeVisible();
    backend.identity.expireAccessTokens();
    backend.identity.clearCookies();
    await page.getByLabel("Range").selectOption("30d");
    await landsOn(page, "/account/sign-in/?next=%2Fdashboard%2F");
    await signInThroughForm(page, ADA);
    await landsOn(page, "/dashboard/");
  });

  test("follows a sign-out in another tab", async ({ page, context, baseURL }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    await openAccount(page, "/account/properties/");
    const other = await context.newPage();
    const otherProblems = await watchPage(other, baseURL ?? "http://invalid");
    await other.goto("/account/");
    await hydrated(other, "site-account-page");
    await other.locator(".account-card").getByRole("button", { name: "Sign out" }).click();
    await expect(other).toHaveURL(`${BACKEND_SITE}/account/sign-in/`, { timeout: 10_000 });
    await landsOn(page, "/account/sign-in/?next=%2Faccount%2Fproperties%2F");
    await other.close();
    expect(otherProblems).toEqual([]);
  });
});
