import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { focusPath, openIdentity, PASSWORD, signInThroughForm } from "./identity-page";

// idg-profile looks up the change of address waiting for its link again when its tab is seen again
// and when another tab of the page says it changed. An answer that changes nothing must leave the
// page alone: no redraw, no focus moved, nothing shifted. One that does moves focus only when it
// was on something the change took away.

const NEW_EMAIL = "ada.new@example.com";

const profile = (page: Page) => page.locator("#profile");
const part = (page: Page, name: string) => profile(page).locator(`[part="${name}"]`);
const newAddress = (page: Page) => profile(page).locator('idg-input[name="newEmail"] input');

/** Signs in, and signs another tab of the page in: a client on the same channel. */
async function signInInTwoTabs(page: Page): Promise<void> {
  await openIdentity(page);
  await signInThroughForm(page);
  await expect(part(page, "email-current")).toBeVisible();
  await page.evaluate(
    `(async (fixture) => {
      const client = fixture.makeClient();
      await client.restore();
      window.otherTab = client;
    })(window.identityFixture)`,
  );
}

/** What the other tab does: `ask`, `resend`, `cancel` or `signOut`. */
async function elsewhere(page: Page, action: "ask" | "resend" | "cancel" | "signOut") {
  const calls = {
    ask: `requestEmailChange(${JSON.stringify({ email: NEW_EMAIL, password: PASSWORD })})`,
    resend: "resendEmailChange()",
    cancel: "cancelEmailChange()",
    signOut: "signOut()",
  };
  await page.evaluate(`window.otherTab.${calls[action]}`);
}

/** How many times the page's profile, or anything else, asked for the change waiting. */
const looks = (page: Page) =>
  page.evaluate<number>(
    `window.identityFixture.api.requests.filter(
      (request) => request.method === "GET" && request.path.startsWith("/api/email-changes?fields[0]=newEmail"),
    ).length`,
  );

/** Hides the tab from the page and shows it again, `times` times. */
async function toggle(page: Page, times: number): Promise<void> {
  await page.evaluate((times) => {
    let hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    for (let turn = 0; turn < times * 2; turn += 1) {
      hidden = !hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    }
  }, times);
}

/** Records every change of the profile's shadow tree and every shift of the page from now on. */
async function watchForChanges(page: Page): Promise<() => Promise<unknown[]>> {
  await page.evaluate(() => {
    const seen: unknown[] = [];
    Object.assign(window, { seen });
    const root = document.getElementById("profile")?.shadowRoot;
    if (!root) throw new Error("no profile");
    new MutationObserver((records) => {
      for (const record of records) seen.push(`${record.type} of ${record.target.nodeName}`);
    }).observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.push(entry.entryType);
    }).observe({ type: "layout-shift" });
    document.addEventListener("focusin", () => seen.push("focus moved"), true);
  });
  return () =>
    page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return (window as unknown as { seen: unknown[] }).seen;
    });
}

test.describe("idg-profile looks up the waiting change of address again", () => {
  test("changing nothing on the page, focus and all, when the answer is the same", async ({
    page,
  }) => {
    await signInInTwoTabs(page);
    await elsewhere(page, "ask");
    await expect(part(page, "email-pending")).toContainText(NEW_EMAIL);
    const cancel = profile(page).getByRole("button", { name: "Cancel the change" });
    await cancel.focus();
    const seen = await watchForChanges(page);
    const before = await looks(page);
    await toggle(page, 1);
    // The look owed to the first showing comes at the latest five seconds after the last one.
    await expect.poll(() => looks(page), { timeout: 10_000 }).toBe(before + 1);
    expect(await seen()).toEqual([]);
    await expect(cancel).toBeFocused();
  });

  test("showing a change asked for in another tab, with focus elsewhere left where it is", async ({
    page,
  }) => {
    await signInInTwoTabs(page);
    const name = profile(page).locator('idg-input[name="displayName"] input');
    await name.fill("Ada L");
    await elsewhere(page, "ask");
    await expect(part(page, "email-pending")).toContainText(NEW_EMAIL);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Ada L");
  });

  test("moving focus from the form a change replaces to the note about it, and back when it is cancelled", async ({
    page,
  }) => {
    await signInInTwoTabs(page);
    await newAddress(page).focus();
    await elsewhere(page, "ask");
    await expect(part(page, "email-pending")).toBeFocused();
    await profile(page).getByRole("button", { name: "Send the link again" }).focus();
    await elsewhere(page, "cancel");
    await expect(newAddress(page)).toBeFocused();
    expect((await focusPath(page)).at(0)).toBe("idg-profile#profile");
  });

  test("leaving a new address being typed as it is", async ({ page }) => {
    await signInInTwoTabs(page);
    await newAddress(page).pressSequentially("ada.other");
    const before = await looks(page);
    await elsewhere(page, "ask");
    await expect.poll(() => looks(page)).toBe(before + 1);
    await newAddress(page).pressSequentially("@example.com");
    await expect(newAddress(page)).toHaveValue("ada.other@example.com");
    await expect(part(page, "email-pending")).toHaveCount(0);
  });

  test("with one look for a tab shown and hidden fifty times, and none once signed out", async ({
    page,
  }) => {
    await signInInTwoTabs(page);
    const before = await looks(page);
    await toggle(page, 50);
    await expect.poll(() => looks(page), { timeout: 10_000 }).toBe(before + 1);
    await page.evaluate("window.identityFixture.client.signOut()");
    await expect(profile(page)).toHaveCount(1);
    const requests = () => page.evaluate<number>("window.identityFixture.api.requests.length");
    const after = await requests();
    await toggle(page, 50);
    // As long as a look could be owed for.
    await page.waitForTimeout(5_500);
    expect(await requests()).toBe(after);
  });
});
