import { expect, test } from "./fixtures";
import { field } from "./account-page";
import {
  DEMO,
  askForCode,
  chooseForm,
  openDemo,
  signInAs,
  signInWithAnotherDevice,
} from "./identity-demo-page";
import { IDENTITY_DEMO_TAG } from "./parts";

const TAG = { tag: IDENTITY_DEMO_TAG };

/** What the demo says of the other device, which is a status line that is empty when there is none. */
const DEVICE_NOTICE = ".demo-device [role='status']";
/** The most sessions an account holds and the most accounts the demo holds (mock-backend/limits.ts). */
const SESSIONS = 20;
const ACCOUNTS = 20;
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

test.describe("what the identity demo does at its limits", () => {
  test(
    "keeps the visitor's own session at the most sessions, and says why no device is added",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await signInAs(page, DEMO);
      await expect(page.locator("idg-profile")).toBeVisible();
      const sessions = page.locator("bdi.session-device-name");
      const add = page.getByRole("button", { name: "Sign in on another device" });
      await expect(add).not.toHaveAttribute("aria-disabled", "true");
      // The status is in the accessibility tree before it has words, so that the words are
      // announced when they come, and it takes no room while it has none.
      await expect(page.locator(".demo-device").getByRole("status")).toHaveCount(1);
      const room = await page.locator(".demo-device").boundingBox();
      const button = await add.boundingBox();
      expect(room?.height).toBeCloseTo(button?.height ?? 0, 0);
      for (let held = 1; held < SESSIONS; held += 1) {
        await expect(sessions).toHaveCount(held);
        await add.click();
      }
      await expect(sessions).toHaveCount(SESSIONS);
      await expect(page.locator(DEVICE_NOTICE)).toContainText(`holds ${String(SESSIONS)} sessions`);
      await expect(add).toHaveAttribute("aria-disabled", "true");
      await expect(add).toHaveAccessibleDescription(/End one in the list/);
      // One press more changes nothing: the visitor is still signed in on this browser, with
      // every session they had.
      await add.click({ force: true });
      await expect(sessions).toHaveCount(SESSIONS);
      await expect(page.locator(".session-current")).toHaveCount(1);
      await expect(page.locator("idg-profile")).toBeVisible();
      // Ending one from the list makes room, and the notice and the button follow.
      await page
        .locator("idg-profile")
        .getByRole("button", { name: /Sign out.*Safari on iPhone/ })
        .first()
        .click();
      await expect(sessions).toHaveCount(SESSIONS - 1);
      await expect(add).not.toHaveAttribute("aria-disabled", "true");
      await expect(page.locator(DEVICE_NOTICE)).not.toContainText("holds");
    },
  );

  test(
    "says that it is full by the register form, where the client can only say that something went wrong",
    TAG,
    async ({ page }) => {
      test.setTimeout(120_000);
      // The backend lets ten registrations through in a minute, as camis does. The page's clock is
      // moved on past that minute, so the test is not made to wait it out.
      await page.clock.install();
      await openDemo(page);
      const full = page.locator(".demo-full");
      const form = page.getByRole("group", { name: "Register" });
      const register = async (name: string) => {
        await chooseForm(page, "Register");
        await field(page, "username").fill(name);
        await field(page, "email").fill(`${name}@example.test`);
        await field(page, "password").fill(`${name}-password-1`);
        await page.getByRole("button", { name: "Create account" }).click();
      };
      // The demo account is one of the accounts, so one fewer than the most is left to make.
      for (let made = 1; made < ACCOUNTS; made += 1) {
        if (made % 8 === 0) await page.clock.fastForward(61_000);
        await chooseForm(page, "Register");
        await expect(full).toHaveText("");
        await register(`visitor${String(made)}`);
        await expect(page.locator("idg-profile")).toBeVisible();
        await page.getByRole("button", { name: "Sign out everywhere" }).click();
        await expect(page.locator("idg-sign-in")).toBeVisible();
      }
      await chooseForm(page, "Register");
      await expect(full).toContainText(`holds ${String(ACCOUNTS)} accounts`);
      await expect(full).toHaveRole("status");
      await expect(form).toHaveAccessibleDescription(/holds 20 accounts/);
      await expect(full).toContainText("Start again");
      await register("onetoomany");
      await expect(page.locator("idg-register")).toContainText("Something went wrong");
      await expect(page.locator("idg-profile")).toBeHidden();
      await expect(full).toBeVisible();
      await page.getByRole("button", { name: "Start again" }).click();
      await chooseForm(page, "Register");
      await expect(full).toHaveText("");
      await expect(form).toHaveAccessibleDescription("");
      await register("onetoomany");
      await expect(page.locator("idg-profile")).toBeVisible();
    },
  );
});
