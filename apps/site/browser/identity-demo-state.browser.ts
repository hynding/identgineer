import { expect, test } from "./fixtures";
import { field } from "./account-page";
import {
  DEMO,
  askForCode,
  chooseForm,
  openDemo,
  signInWithAnotherDevice,
} from "./identity-demo-page";
import { IDENTITY_DEMO_TAG } from "./parts";

const TAG = { tag: IDENTITY_DEMO_TAG };

/** What the demo says of the other device, which is a status line that is empty when there is none. */
const DEVICE_NOTICE = ".demo-device [role='status']";
const NOTICE_TEXT = "Another device signed in. It is in the list of sessions.";

test.describe("what the identity demo says of the other device", () => {
  test(
    "is said while its session is open and goes when it is ended from the list",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await signInWithAnotherDevice(page);
      await expect(page.locator(DEVICE_NOTICE)).toHaveText(NOTICE_TEXT);
      await page
        .locator("idg-profile")
        .getByRole("button", { name: /Sign out.*Safari on iPhone/ })
        .click();
      await expect(
        page.locator("bdi.session-device-name", { hasText: "Safari on iPhone" }),
      ).toHaveCount(0);
      await expect(page.locator(DEVICE_NOTICE)).toHaveText("");
    },
  );

  test(
    "is not said to another account that signs in after the visitor signed out",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await signInWithAnotherDevice(page);
      await expect(page.locator(DEVICE_NOTICE)).toHaveText(NOTICE_TEXT);
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      await chooseForm(page, "Register");
      await field(page, "username").fill("bob");
      await field(page, "email").fill("bob@example.test");
      await field(page, "password").fill("bobs-password-1");
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page.locator("idg-profile")).toBeVisible();
      await expect(page.locator(DEVICE_NOTICE)).toHaveText("");
      await expect(page.locator("bdi.session-device-name")).toHaveCount(1);
    },
  );

  test(
    "is not said after the guide's own reset step, which ends every session",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await signInWithAnotherDevice(page);
      await expect(page.locator(DEVICE_NOTICE)).toHaveText(NOTICE_TEXT);
      await page.getByRole("button", { name: "Sign out everywhere" }).click();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      await askForCode(page, DEMO.email);
      await page.getByRole("button", { name: "I have the code" }).click();
      const code = (await page.locator(".demo-mail").first().locator("code").innerText()).trim();
      await field(page, "code").fill(code);
      await field(page, "password").fill("brand-new-password-3");
      await field(page, "passwordConfirmation").fill("brand-new-password-3");
      await page.getByRole("button", { name: "Set new password" }).click();
      await expect(page.locator("idg-profile")).toBeVisible();
      await expect(page.locator(DEVICE_NOTICE)).toHaveText("");
      await expect(page.locator("bdi.session-device-name")).toHaveCount(1);
    },
  );
});

test.describe("starting the identity demo again", () => {
  test(
    "keeps the focus on the button and says so, each time, by keyboard",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const again = page.getByRole("button", { name: "Start again" });
      const said = page.locator(".demo-restarted");
      await expect(said).toHaveText("");
      await again.focus();
      await page.keyboard.press("Enter");
      await expect(said).toContainText("Started again");
      await expect(again).toBeFocused();
      // The same words a second time are a new node, which is what a live region announces.
      await said.locator("span").evaluate((node) => {
        (node as HTMLElement & { heard?: boolean }).heard = true;
      });
      await page.keyboard.press("Enter");
      // The page draws the restart a moment after the key, so the marked node is waited out.
      await expect
        .poll(() =>
          said
            .locator("span")
            .evaluate((node) => (node as HTMLElement & { heard?: boolean }).heard ?? false),
        )
        .toBe(false);
      await expect(said).toContainText("Started again");
      await expect(again).toBeFocused();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    },
  );

  test(
    "clears the account that was signed in and the other device's notice",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await signInWithAnotherDevice(page);
      await page.getByRole("button", { name: "Start again" }).click();
      await expect(page.locator("idg-sign-in")).toBeVisible();
      await expect(page.locator(DEVICE_NOTICE)).toHaveText("");
      await expect(page.locator(".demo-restarted")).toContainText("Started again");
    },
  );
});
