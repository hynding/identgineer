import type { Request } from "@playwright/test";
import { expect, test } from "./fixtures";
import { field, drawn, storedText } from "./account-page";
import {
  DEMO,
  chooseForm,
  listedMails,
  listedRequests,
  openDemo,
  signInAs,
} from "./identity-demo-page";
import { IDENTITY_DEMO_TAG } from "./parts";

const TAG = { tag: IDENTITY_DEMO_TAG };

const NEW_ACCOUNT = {
  username: "ada",
  email: "ada@example.test",
  password: "analytical-engine-1",
} as const;
const NEW_PASSWORD = "difference-engine-2";

/** Everything a visitor or a reader of the page could find a secret in. */
async function visibleSecrets(page: import("@playwright/test").Page): Promise<string> {
  return JSON.stringify([
    page.url(),
    await page.locator(".demo-log").innerText(),
    await storedText(page),
  ]);
}

test.describe("the identity demo", () => {
  test(
    "runs the account flow from registering to a new password, and nothing leaves the page",
    TAG,
    async ({ page, context }) => {
      test.setTimeout(90_000);
      const consoleText: string[] = [];
      page.on("console", (message) => consoleText.push(message.text()));
      await openDemo(page);
      await drawn(page);
      // The browser's own account of every request, the site's origin included, from here on: the
      // page, its scripts and its styles are all loaded, so a request now is the demo's, or the
      // loading of the code of a component the demo draws for the first time.
      const sent: Request[] = [];
      const record = (request: Request) => sent.push(request);
      context.on("request", record);

      // Register an account, which signs it in.
      await chooseForm(page, "Register");
      await field(page, "username").fill(NEW_ACCOUNT.username);
      await field(page, "email").fill(NEW_ACCOUNT.email);
      await field(page, "password").fill(NEW_ACCOUNT.password);
      await page.locator("idg-register").getByRole("button", { name: "Create account" }).click();
      await expect(page.locator("idg-profile")).toBeVisible();
      await expect(page.locator("idg-user-menu")).toContainText(NEW_ACCOUNT.username);

      // Sign out, and sign in again.
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      await signInAs(page, NEW_ACCOUNT);
      await expect(page.locator("idg-profile")).toBeVisible();

      // Edit the profile.
      await page.locator("idg-profile").getByLabel("Display name").fill("Ada");
      await page.getByRole("button", { name: "Save profile" }).click();
      await expect(page.getByText("Profile saved.")).toBeVisible();

      // Another device signs in, and its session is ended from the list.
      await page.getByRole("button", { name: "Sign in on another device" }).click();
      await expect(
        page.locator("bdi.session-device-name", { hasText: "Safari on iPhone" }),
      ).toBeVisible();
      await page
        .locator("idg-profile")
        .getByRole("button", { name: /Sign out.*Safari on iPhone/ })
        .click();
      await expect(page.getByText("The session is signed out.")).toBeVisible();
      await expect(
        page.locator("bdi.session-device-name", { hasText: "Safari on iPhone" }),
      ).toHaveCount(0);

      // Sign out, and reset the password with the code the mail holds.
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await chooseForm(page, "Reset password");
      await field(page, "email").fill(NEW_ACCOUNT.email);
      await page.getByRole("button", { name: "Send reset link" }).click();
      await page.getByRole("button", { name: "I have the code" }).click();
      const mail = page.locator(".demo-mail").first();
      await expect(mail).toContainText("usable");
      const code = (await mail.locator("code").innerText()).trim();
      expect(code).toMatch(/^[A-Z0-9]{8}$/);
      await field(page, "code").fill(code);
      await field(page, "password").fill(NEW_PASSWORD);
      await field(page, "passwordConfirmation").fill(NEW_PASSWORD);
      await page.getByRole("button", { name: "Set new password" }).click();
      await expect(page.locator("idg-profile")).toBeVisible();
      await expect(mail).toContainText("used");

      // The old password no longer signs in; the new one does.
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await signInAs(page, { email: NEW_ACCOUNT.email, password: NEW_ACCOUNT.password });
      await expect(page.locator("idg-sign-in idg-alert")).toBeVisible();
      await signInAs(page, { email: NEW_ACCOUNT.email, password: NEW_PASSWORD });
      await expect(page.locator("idg-profile")).toBeVisible();

      // Only the first drawing of a component asks for anything, and what it asks for is exact: a
      // script of the site's own code, from its own origin, under /build/, by GET, with no query,
      // no body and no authorization or cookie. None goes to the demo's backend or to another host.
      const origin = new URL(page.url()).origin;
      const described = await Promise.all(
        sent.map(async (request) => {
          const url = new URL(request.url());
          const headers = await request.allHeaders();
          return {
            method: request.method(),
            origin: url.origin,
            pathPattern: /^\/build\/p-[\w-]+(\.entry)?\.js$/.test(url.pathname),
            search: url.search,
            body: request.postData(),
            type: request.resourceType(),
            credentials: ["authorization", "cookie"].filter((name) => name in headers),
          };
        }),
      );
      expect(described.length).toBeGreaterThan(0);
      for (const request of described) {
        expect(request).toEqual({
          method: "GET",
          origin,
          pathPattern: true,
          search: "",
          body: null,
          type: "script",
          credentials: [],
        });
      }

      // With every component loaded, a second round of the flow sends nothing at all.
      sent.length = 0;
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await signInAs(page, DEMO);
      await expect(page.locator("idg-profile")).toBeVisible();
      await page.getByRole("button", { name: "Sign in on another device" }).click();
      // The second device the demo adds, as the names go round.
      await expect(
        page.locator("bdi.session-device-name", { hasText: "Edge on Windows" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      context.off("request", record);
      expect(sent.map((request) => `${request.method()} ${request.url()}`)).toEqual([]);

      // The log names method, route and status, and nothing of what was sent.
      const log = await listedRequests(page);
      // The latest thirty, which the page lists of the backend's hundred.
      expect(log).toHaveLength(30);
      for (const line of log) expect(line).toMatch(/^[A-Z]+ \/[^ ]* \d{3}$/);
      expect(log).toContain("POST /api/auth/local 200");
      expect(log).toContain("DELETE /api/auth/sessions/{sessionId} 200");
      const secrets = [NEW_ACCOUNT.password, NEW_PASSWORD, DEMO.password, code];
      const where = await visibleSecrets(page);
      for (const secret of secrets) {
        expect(where).not.toContain(secret);
        expect(consoleText.join("\n")).not.toContain(secret);
      }
    },
  );

  test(
    "starts again from the demo account alone, with no request, mail or account of the run before",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await chooseForm(page, "Register");
      await field(page, "username").fill(NEW_ACCOUNT.username);
      await field(page, "email").fill(NEW_ACCOUNT.email);
      await field(page, "password").fill(NEW_ACCOUNT.password);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page.locator("idg-profile")).toBeVisible();
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await chooseForm(page, "Reset password");
      await field(page, "email").fill(NEW_ACCOUNT.email);
      await page.getByRole("button", { name: "Send reset link" }).click();
      await expect(page.locator(".demo-mail")).toHaveCount(1);

      await page.getByRole("button", { name: "Start again" }).click();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      await expect(page.locator(".demo-mail")).toHaveCount(0);
      await expect(page.getByText("No mail yet.")).toBeVisible();
      // The new client asks the new backend whether it has a session, and nothing else has happened.
      await expect.poll(() => listedRequests(page)).toEqual(["POST /api/auth/refresh 400"]);

      await signInAs(page, NEW_ACCOUNT);
      await expect(page.locator("idg-sign-in idg-alert")).toBeVisible();
      await signInAs(page, DEMO);
      await expect(page.locator("idg-profile")).toBeVisible();
    },
  );

  test(
    "lets a code work for ten minutes, then marks it expired and refuses it",
    TAG,
    async ({ page }) => {
      await page.clock.install();
      await openDemo(page);
      await chooseForm(page, "Reset password");
      await field(page, "email").fill(DEMO.email);
      await page.getByRole("button", { name: "Send reset link" }).click();
      await page.getByRole("button", { name: "I have the code" }).click();
      const mail = page.locator(".demo-mail").first();
      await expect(mail).toContainText("usable");
      const code = (await mail.locator("code").innerText()).trim();

      await page.clock.fastForward("09:59");
      await expect(mail).toContainText("usable");
      await page.clock.fastForward("00:02");
      await expect(mail).toContainText("expired");

      await field(page, "code").fill(code);
      await field(page, "password").fill(NEW_PASSWORD);
      await field(page, "passwordConfirmation").fill(NEW_PASSWORD);
      await page.getByRole("button", { name: "Set new password" }).click();
      await expect(page.locator("idg-password-reset idg-alert")).toBeVisible();
      await expect(page.locator("idg-profile")).toBeHidden();
      expect((await listedRequests(page)).at(-1)).toBe("POST /api/auth/reset-password 400");
    },
  );

  test("marks the older of two codes replaced, and only the newer works", TAG, async ({ page }) => {
    await openDemo(page);
    await chooseForm(page, "Reset password");
    await field(page, "email").fill(DEMO.email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.locator(".demo-mail")).toHaveCount(1);
    await page.getByRole("button", { name: "I have the code" }).click();
    await page.getByRole("button", { name: "Ask for another code" }).click();
    await field(page, "email").fill(DEMO.email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.locator(".demo-mail")).toHaveCount(2);
    const mails = await listedMails(page);
    expect(mails[0]).toContain("usable");
    expect(mails[1]).toContain("replaced");
    const codeOf = (index: number) =>
      page.locator(".demo-mail").nth(index).locator("code").innerText();
    const [newer, older] = [(await codeOf(0)).trim(), (await codeOf(1)).trim()];

    await page.getByRole("button", { name: "I have the code" }).click();
    await field(page, "password").fill(NEW_PASSWORD);
    await field(page, "passwordConfirmation").fill(NEW_PASSWORD);
    await field(page, "code").fill(older);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.locator("idg-password-reset idg-alert")).toBeVisible();
    await expect(page.locator("idg-profile")).toBeHidden();
    // A refused attempt clears the passwords, as the library's form does.
    await field(page, "code").fill(newer);
    await field(page, "password").fill(NEW_PASSWORD);
    await field(page, "passwordConfirmation").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.locator("idg-profile")).toBeVisible();
  });

  test(
    "keeps to its own channel, takes no lock and stores nothing, as a session of the site would be unaffected",
    TAG,
    async ({ page }) => {
      await page.addInitScript(() => {
        const seen = { channels: [] as string[], locks: 0 };
        Object.assign(window, { seenByDemo: seen });
        const Original = BroadcastChannel;
        window.BroadcastChannel = class extends Original {
          constructor(name: string) {
            super(name);
            seen.channels.push(name);
          }
        };
        const request = navigator.locks.request.bind(navigator.locks);
        Object.defineProperty(navigator.locks, "request", {
          value: (...args: unknown[]) => {
            seen.locks += 1;
            return (request as (...rest: unknown[]) => unknown)(...args);
          },
        });
      });
      await openDemo(page);
      await signInAs(page, DEMO);
      await expect(page.locator("idg-profile")).toBeVisible();
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      const seen = await page.evaluate(
        () =>
          (window as unknown as { seenByDemo: { channels: string[]; locks: number } }).seenByDemo,
      );
      expect(seen.locks).toBe(0);
      expect(seen.channels).toHaveLength(1);
      expect(seen.channels[0]).toMatch(/^identgineer-sandbox-identity-demo-[0-9a-f-]{36}$/);
      expect(await storedText(page)).toBe('[[],[],""]');
    },
  );

  test("draws a hostile name as text", TAG, async ({ page }) => {
    const hostile = "<img src=x onerror=alert(1)>";
    await openDemo(page);
    await chooseForm(page, "Register");
    await field(page, "username").fill(hostile);
    await field(page, "email").fill(NEW_ACCOUNT.email);
    await field(page, "password").fill(NEW_ACCOUNT.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("idg-profile")).toBeVisible();
    await expect(page.locator("idg-user-menu")).toContainText(hostile);
    await expect(page.locator("img")).toHaveCount(0);
  });
});
