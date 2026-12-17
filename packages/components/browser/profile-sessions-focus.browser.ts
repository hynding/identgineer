import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { focusPath, openIdentity, signInThroughForm } from "./identity-page";

// Ending a session from idg-profile's list removes its row, button and all. Focus must not fall to
// the page's body with it: it goes to the next session's button, else the previous one's, else the
// list's heading, and the live region says the session is signed out.

interface FixtureHandle {
  api: { respondNext: (method: string, path: string, answer: unknown) => void };
}

const AT = "2026-01-01T00:00:00.000Z";
const SESSIONS = [
  { id: "here", deviceName: "This laptop", current: true, lastActiveAt: AT },
  { id: "phone", deviceName: "Phone", current: false, lastActiveAt: AT },
  { id: "tablet", deviceName: "Tablet", current: false, lastActiveAt: AT },
  { id: "desktop", deviceName: "Desktop", current: false, lastActiveAt: AT },
];

/** Signs in with the sessions listed, and answers the end of `ended` and the list without it. */
async function signInWithSessions(
  page: Page,
  sessions: typeof SESSIONS,
  ended: string,
  outcome: "ended" | "network-error" = "ended",
): Promise<void> {
  await openIdentity(page);
  await page.evaluate(
    `((fixture, sessions, ended, outcome) => {
      fixture.api.respondNext("GET", "/api/auth/sessions", { status: 200, body: { data: sessions } });
      if (outcome === "network-error") {
        fixture.api.respondNext("DELETE", "/api/auth/sessions/" + ended, "network-error");
        return;
      }
      fixture.api.respondNext("DELETE", "/api/auth/sessions/" + ended, { status: 200, body: { data: {} } });
      fixture.api.respondNext("GET", "/api/auth/sessions", {
        status: 200,
        body: { data: sessions.filter((session) => session.id !== ended) },
      });
    })(window.identityFixture, ${JSON.stringify(sessions)}, ${JSON.stringify(ended)}, ${JSON.stringify(outcome)})`,
  );
  await signInThroughForm(page);
  await expect(page.locator("#profile").locator('[part="session"]')).toHaveCount(sessions.length);
}

function signOutButton(page: Page, device: string) {
  return page.locator("#profile").getByRole("button", { name: `Sign out ${device}`, exact: true });
}

/** Presses a session's Sign out by keyboard and waits for its row to go. */
async function endByKeyboard(page: Page, device: string, rowsAfter: number): Promise<void> {
  await signOutButton(page, device).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#profile").locator('[part="session"]')).toHaveCount(rowsAfter);
}

const status = (page: Page) =>
  page.locator("#profile").locator('[part="sessions"] [role="status"]');

test.describe("idg-profile keeps focus on the sessions list as a session is ended", () => {
  test("moves focus to the next session's button", async ({ page }) => {
    await signInWithSessions(page, SESSIONS, "phone");
    await endByKeyboard(page, "Phone", 3);
    await expect(signOutButton(page, "Tablet")).toBeFocused();
    await expect(status(page)).toHaveText("The session is signed out.");
  });

  test("moves focus to the previous session's button when the last one is ended", async ({
    page,
  }) => {
    await signInWithSessions(page, SESSIONS, "desktop");
    await endByKeyboard(page, "Desktop", 3);
    await expect(signOutButton(page, "Tablet")).toBeFocused();
    await expect(status(page)).toHaveText("The session is signed out.");
  });

  test("moves focus to the list's heading when no other session is left", async ({ page }) => {
    await signInWithSessions(page, SESSIONS.slice(0, 2), "phone");
    await endByKeyboard(page, "Phone", 1);
    await expect(
      page.locator("#profile").getByRole("heading", { name: "Where you are signed in" }),
    ).toBeFocused();
    await expect(status(page)).toHaveText("The session is signed out.");
    // The next Tab goes on from the list, not from the top of the page.
    await page.keyboard.press("Tab");
    expect((await focusPath(page)).join(" > ")).toMatch(
      /^idg-profile#profile > idg-button[^>]* > button$/,
    );
    await expect(
      page.locator("#profile").getByRole("button", { name: "Sign out everywhere" }),
    ).toBeFocused();
  });

  test("keeps focus on the button when the session could not be ended", async ({ page }) => {
    await signInWithSessions(page, SESSIONS, "tablet", "network-error");
    await signOutButton(page, "Tablet").focus();
    await page.keyboard.press("Enter");
    await expect(status(page)).not.toHaveText("");
    await expect(page.locator("#profile").locator('[part="session"]')).toHaveCount(4);
    await expect(signOutButton(page, "Tablet")).toBeFocused();
  });
});
