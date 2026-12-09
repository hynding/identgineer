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
      // page, its scripts and its styles are all loaded, so any request now is the demo's.
      const sent: string[] = [];
      const record = (request: Request) => sent.push(`${request.method()} ${request.url()}`);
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
      await expect(mail).toContainText("expired");

      // The old password no longer signs in; the new one does.
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await signInAs(page, { email: NEW_ACCOUNT.email, password: NEW_ACCOUNT.password });
      await expect(page.locator("idg-sign-in idg-alert")).toBeVisible();
      await signInAs(page, { email: NEW_ACCOUNT.email, password: NEW_PASSWORD });
      await expect(page.locator("idg-profile")).toBeVisible();

      context.off("request", record);
      expect(sent).toEqual([]);

      // The log names method, route and status, and nothing of what was sent.
      const log = await listedRequests(page);
      expect(log.length).toBeGreaterThan(10);
      for (const line of log) expect(line).toMatch(/^[A-Z]+ \/[^ ]* \d{3}$/);
      expect(log).toContain("POST /api/auth/local/register 200");
      const secrets = [NEW_ACCOUNT.password, NEW_PASSWORD, DEMO.password, code];
      const where = await visibleSecrets(page);
      for (const secret of secrets) {
        expect(where).not.toContain(secret);
        expect(consoleText.join("\n")).not.toContain(secret);
      }
    },
  );
});
