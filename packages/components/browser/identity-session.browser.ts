import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  PASSWORD,
  focusPath,
  inputOf,
  openIdentity,
  recordedEvents,
  signInThroughForm,
} from "./identity-page";

const trigger = (page: Page) => page.locator("#menu").locator('[part="trigger"] button');

interface FixtureHandle {
  api: { respondNext: (method: string, path: string, answer: unknown) => void };
  makeClient: () => {
    restore: () => Promise<unknown>;
    signOut: () => Promise<unknown>;
    dispose: () => void;
  };
  releaseRestore: () => void;
}

/** Runs `script` in the page with the fixture's API and client. */
function withFixture(page: Page, script: (fixture: FixtureHandle) => unknown): Promise<unknown> {
  return page.evaluate(`(${script.toString()})(window.identityFixture)`);
}

test.describe("idg-session-guard", () => {
  test("shows the pending slot while the state is unknown, then the fallback, never the content", async ({
    page,
  }) => {
    await openIdentity(page, "?hold-restore");
    await expect(page.locator("#guard-pending")).toBeVisible();
    await expect(page.locator("#guard-fallback")).toBeHidden();
    await expect(page.locator("#profile")).toBeHidden();
    await expect(page.locator("#menu").locator('[part="trigger"]')).toHaveCount(0);
    await withFixture(page, (fixture) => {
      fixture.releaseRestore();
    });
    await expect(page.locator("#guard-fallback")).toBeVisible();
    await expect(page.locator("#guard-pending")).toBeHidden();
    await expect(page.locator("#profile")).toBeHidden();
    const changes = (await recordedEvents(page)).filter(
      (event) => event.type === "idgSessionChange",
    );
    expect(changes.at(-1)).toEqual({
      type: "idgSessionChange",
      detail: { status: "signed-out", reason: "no-session" },
    });
  });

  test("says so when the restore cannot reach the server, and Try again recovers", async ({
    page,
  }) => {
    await openIdentity(page, "?restore-fail");
    const notice = page.locator("#guard").locator('[part="unreachable"]');
    await expect(notice).toContainText("The service could not be reached.");
    await expect(page.locator("#guard-pending")).toBeHidden();
    await expect(page.locator("#profile")).toBeHidden();
    await notice.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("#guard-fallback")).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  });

  test("shows the content once signed in, and says so with an event", async ({ page }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    await expect(page.locator("#profile")).toBeVisible();
    const changes = (await recordedEvents(page)).filter(
      (event) => event.type === "idgSessionChange",
    );
    expect(changes.at(-1)).toEqual({ type: "idgSessionChange", detail: { status: "signed-in" } });
  });
});

test.describe("idg-user-menu", () => {
  test("opens by keyboard on the user's name, with the page's items and sign-out", async ({
    page,
  }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    await expect(trigger(page)).toHaveAccessibleName("Account menu for ada");
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#menu")).toMatchAriaSnapshot(`
      - button "Account menu for ada"
      - menu:
        - group "Signed in as ada":
          - text: Signed in as ada
          - menuitem "Your profile"
          - menuitem "Help"
        - separator
        - menuitem "Sign out"
    `);
    const item = (name: string) => page.locator("#menu").getByRole("menuitem", { name });
    await expect(item("Your profile")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(item("Help")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await recordedEvents(page)).filter((event) => event.type === "idgSelect"))
      .toEqual([{ type: "idgSelect", detail: { value: "help" } }]);
    expect(await focusPath(page)).toContain("idg-user-menu#menu");
  });

  test("signs out from the menu, says so politely, and shows the signed-out slot", async ({
    page,
  }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    await trigger(page).click();
    await page.locator("#menu").getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.locator("#menu").getByRole("status")).toHaveText("You are signed out.");
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.locator("#guard-fallback")).toBeVisible();
    await expect(page.locator("#menu").locator('[part="outcome"]')).toHaveCount(0);
    expect((await recordedEvents(page)).filter((event) => event.type === "idgSignedOut")).toEqual([
      { type: "idgSignedOut", detail: { outcome: "signed-out" } },
    ]);
  });

  test("tells the user plainly when the server could not be reached", async ({ page }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    await withFixture(page, (fixture) => {
      fixture.api.respondNext("POST", "/api/auth/logout", "network-error");
    });
    await trigger(page).click();
    await page.locator("#menu").getByRole("menuitem", { name: "Sign out" }).click();
    const outcome = page.locator("#menu").locator('[part="outcome"]');
    await expect(outcome).toHaveText(
      "You are signed out on this device, but the server could not be reached. Your session may stay active there until it expires.",
    );
    await expect(outcome).toHaveAttribute("variant", "warning");
    await outcome.getByRole("button", { name: "Dismiss" }).click();
    await expect(outcome).toHaveCount(0);
  });
});

test.describe("identity components across tabs", () => {
  test("a sign-out in another tab takes every component back to signed out", async ({ page }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    // The profile's first requests are answered: one refused as the other tab signs out has this tab
    // find its session over, now and then before the notice comes ("expired").
    await expect(page.locator("#profile").locator('[part="session"]')).toHaveCount(1);
    await expect(page.locator("#profile").locator("idg-skeleton")).toHaveCount(0);
    // A second client on the page's channel stands in for another tab of the same site.
    await withFixture(page, async (fixture) => {
      const other = fixture.makeClient();
      await other.restore();
      await other.signOut();
      other.dispose();
    });
    await expect(page.locator("#menu").locator('[part="trigger"]')).toHaveCount(0);
    await expect(page.locator("#guard-fallback")).toBeVisible();
    await expect(page.locator("#profile")).toBeHidden();
    const events = await recordedEvents(page);
    expect(events.filter((event) => event.type === "idgSignedOut")).toEqual([]);
    expect(events.filter((event) => event.type === "idgSessionChange").at(-1)).toEqual({
      type: "idgSessionChange",
      detail: { status: "signed-out", reason: "other-tab" },
    });
  });
});

test.describe("idg-profile", () => {
  test("saves the profile by keyboard and says so", async ({ page }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    const displayName = inputOf(page, "#profile", "displayName");
    await expect(displayName).toHaveValue("ada");
    await displayName.fill("Ada Lovelace");
    await displayName.press("Enter");
    await expect(page.locator("#profile").locator('[part="details-saved"]')).toHaveText(
      "Profile saved.",
    );
    expect(
      (await recordedEvents(page)).filter((event) => event.type === "idgProfileSaved"),
    ).toHaveLength(1);
  });

  test("changes the password, then lists this device's session and signs out everywhere", async ({
    page,
  }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    const profile = page.locator("#profile");
    await inputOf(page, "#profile", "currentPassword").fill(PASSWORD);
    await inputOf(page, "#profile", "newPassword").fill("a brand new passphrase");
    await inputOf(page, "#profile", "passwordConfirmation").fill("a brand new passphrase");
    await inputOf(page, "#profile", "passwordConfirmation").press("Enter");
    await expect(profile.locator('[part="password-saved"]')).toContainText("Password changed.");
    await expect(inputOf(page, "#profile", "currentPassword")).toHaveValue("");
    await expect(profile.locator('[part="session"]')).toHaveCount(1);
    await expect(profile.locator('[part="session"]')).toContainText("This device");
    await profile.getByRole("button", { name: "Sign out everywhere" }).click();
    await expect(page.locator("#guard-fallback")).toBeVisible();
    await expect(page.locator("#menu").locator('[part="trigger"]')).toHaveCount(0);
  });
});

test.describe("idg-profile with what a backend may send", () => {
  for (const width of [320, 1280]) {
    test(`draws each session's device name as text within the profile at ${String(width)}px, however long, whatever it holds`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openIdentity(page);
      await withFixture(page, (fixture) => {
        const at = "2026-01-01T00:00:00.000Z";
        fixture.api.respondNext("GET", "/api/auth/sessions", {
          status: 200,
          body: {
            data: [
              { id: "s1", deviceName: "D".repeat(3000), current: true, lastActiveAt: at },
              {
                id: "s2",
                deviceName: "<b>bold</b> \u202Eevil\u202C <img src=x>",
                current: false,
                lastActiveAt: at,
              },
              { id: "s3", deviceName: "W".repeat(80), current: false, lastActiveAt: at },
            ],
          },
        });
      });
      await signInThroughForm(page);
      const sessions = page.locator("#profile").locator('[part="session"]');
      await expect(sessions).toHaveCount(3);
      await expect(sessions.nth(1)).toContainText("<b>bold</b>");
      await expect(page.locator("#profile").locator("b, img")).toHaveCount(0);
      const misfits = await page.evaluate(() => {
        const profile = document.querySelector("#profile");
        const box = profile?.getBoundingClientRect();
        const found: string[] = [];
        if (!profile?.shadowRoot || !box) return ["no profile"];
        for (const session of profile.shadowRoot.querySelectorAll<HTMLElement>(".session")) {
          const own = session.getBoundingClientRect();
          if (own.right > box.right + 1 || session.scrollWidth > session.clientWidth + 1) {
            found.push(`a session of ${String(Math.round(session.scrollWidth))}px`);
          }
          for (const part of session.querySelectorAll<HTMLElement>("*")) {
            const rect = part.getBoundingClientRect();
            if (rect.width > 0 && rect.right > box.right + 1)
              found.push(`${part.className} spills`);
          }
        }
        const sideways =
          document.documentElement.scrollWidth - document.documentElement.clientWidth;
        if (sideways > 0) found.push(`the page scrolls ${String(sideways)}px sideways`);
        return found;
      });
      expect(misfits).toEqual([]);
    });
  }
});

/** What inside the profile reaches past its inline end, and whether the page scrolls sideways. */
function profileMisfits(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const host = document.querySelector("#profile");
    const box = host?.getBoundingClientRect();
    if (!host?.shadowRoot || !box) return ["no profile"];
    const found: string[] = [];
    for (const element of host.shadowRoot.querySelectorAll<HTMLElement>("*")) {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.right > box.right + 1)
        found.push(`${element.localName}.${element.className} spills`);
    }
    const sideways = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (sideways > 0) found.push(`the page scrolls ${String(sideways)}px sideways`);
    return found;
  });
}

test.describe("idg-profile with values a backend sends for its formatted fields", () => {
  for (const width of [320, 1280]) {
    test(`draws no time that is not a date, and no time zone that is not one, within the profile at ${String(width)}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openIdentity(page);
      await withFixture(page, (fixture) => {
        fixture.api.respondNext("GET", "/api/auth/sessions", {
          status: 200,
          body: {
            data: [
              { id: "s1", deviceName: "Here", current: true, lastActiveAt: "9".repeat(3000) },
              { id: "s2", deviceName: "Words", current: false, lastActiveAt: "not a date at all" },
              { id: "s3", deviceName: "Number", current: false, lastActiveAt: "1" },
              {
                id: "s4",
                deviceName: "Dated",
                current: false,
                lastActiveAt: "2026-01-02T03:04:05.000Z",
              },
            ],
          },
        });
        fixture.api.respondNext("GET", "/api/profiles", {
          status: 200,
          body: {
            data: [
              {
                id: 1,
                documentId: "p1",
                displayName: "Ada",
                bio: null,
                locale: "x".repeat(3000),
                timezone: `Zone/${"Z".repeat(3000)}`,
                marketingOptIn: false,
              },
            ],
            meta: { pagination: { page: 1, pageSize: 25, pageCount: 1, total: 1 } },
          },
        });
      });
      await signInThroughForm(page);
      const profile = page.locator("#profile");
      const sessions = profile.locator('[part="session"]');
      await expect(sessions).toHaveCount(4);
      await expect(sessions.nth(0)).not.toContainText("999");
      await expect(sessions.nth(1)).not.toContainText("not a date");
      await expect(sessions.nth(2)).not.toContainText("Last active");
      await expect(sessions.nth(3)).toContainText("Last active");
      await expect(sessions.nth(3)).toContainText("2026");
      await expect(
        profile.locator('select[name="timezone"] option', { hasText: "ZZZ" }),
      ).toHaveCount(0);
      expect(await profileMisfits(page)).toEqual([]);
    });
  }

  test("wraps a session's note longer than the line within the profile at 320px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await openIdentity(page);
    await page.evaluate(() => {
      const profile = document.querySelector<HTMLElement & { labels?: object }>("#profile");
      if (profile) profile.labels = { lastActive: `${"L".repeat(400)} {time}` };
    });
    await signInThroughForm(page);
    const sessions = page.locator("#profile").locator('[part="session"]');
    await expect(sessions.first()).toContainText("LLLL");
    expect(await profileMisfits(page)).toEqual([]);
  });

  for (const [what, lastActiveAt] of [
    ["null", null],
    ["a number", 1767225600000],
    ["an object", { at: "2026-01-01" }],
  ] as const) {
    test(`says the sessions are unavailable when a time is ${what}`, async ({ page }) => {
      await openIdentity(page);
      await page.evaluate(`window.__lastActiveAt = ${JSON.stringify(lastActiveAt)}`);
      await withFixture(page, (fixture) => {
        fixture.api.respondNext("GET", "/api/auth/sessions", {
          status: 200,
          body: {
            data: [
              {
                id: "s1",
                deviceName: "Here",
                current: true,
                lastActiveAt: (window as unknown as { __lastActiveAt: unknown }).__lastActiveAt,
              },
            ],
          },
        });
      });
      await signInThroughForm(page);
      await expect(page.locator("#profile")).toContainText(
        "The list of sessions is not available.",
      );
    });
  }
});

test.describe("a sign-out the server could not confirm", () => {
  test("Sign out everywhere says so above the fallback, though the profile is gone", async ({
    page,
  }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    await withFixture(page, (fixture) => {
      fixture.api.respondNext("POST", "/api/auth/logout", "network-error");
    });
    await page.locator("#profile").getByRole("button", { name: "Sign out everywhere" }).click();
    await expect(page.locator("#guard-fallback")).toBeVisible();
    await expect(page.locator("#profile")).toBeHidden();
    const notice = page.locator("#guard").locator('[part="sign-out-outcome"]');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("your other sessions may stay signed in");
    expect((await recordedEvents(page)).filter((event) => event.type === "idgSignedOut")).toEqual([
      { type: "idgSignedOut", detail: { outcome: "server-unreachable", everywhere: true } },
    ]);
  });
});

test.describe("focus across sign-in and sign-out", () => {
  test("after Sign out in the menu, focus is on the menu's signed-out content", async ({
    page,
  }) => {
    await openIdentity(page);
    await signInThroughForm(page);
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    // The menu moves focus to its first item a task after it opens.
    await expect(
      page.locator("#menu").getByRole("menuitem", { name: "Your profile" }),
    ).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    const link = page.locator("#menu").getByRole("link", { name: "Sign in", exact: true });
    await expect(link).toBeFocused();
  });
  // The guard's own focus handling is followed in identity-focus.browser.ts.
});

test.describe("identity components and browser storage", () => {
  test("a whole session writes nothing to localStorage, sessionStorage, cookies or IndexedDB", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const writes: string[] = [];
      (window as unknown as { storageWrites: string[] }).storageWrites = writes;
      for (const method of ["setItem", "removeItem", "clear"] as const) {
        const original = Object.getOwnPropertyDescriptor(Storage.prototype, method)?.value as (
          this: Storage,
          ...args: unknown[]
        ) => unknown;
        Storage.prototype[method] = function (this: Storage, ...args: unknown[]) {
          writes.push(`${this === localStorage ? "local" : "session"}Storage.${method}`);
          return original.apply(this, args);
        };
      }
      const cookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
      Object.defineProperty(Document.prototype, "cookie", {
        configurable: true,
        get(this: Document) {
          return cookie?.get?.call(this) as string;
        },
        set(this: Document, value: string) {
          writes.push("document.cookie");
          cookie?.set?.call(this, value);
        },
      });
      const open = IDBFactory.prototype.open.bind(indexedDB);
      IDBFactory.prototype.open = (...args: Parameters<IDBFactory["open"]>) => {
        writes.push("indexedDB.open");
        return open(...args);
      };
    });
    await openIdentity(page);
    await signInThroughForm(page);
    await inputOf(page, "#profile", "displayName").fill("Ada Lovelace");
    await inputOf(page, "#profile", "displayName").press("Enter");
    await expect(page.locator("#profile").locator('[part="details-saved"]')).toBeVisible();
    await trigger(page).click();
    await page.locator("#menu").getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.locator("#guard-fallback")).toBeVisible();
    const state = await page.evaluate(async () => ({
      writes: (window as unknown as { storageWrites: string[] }).storageWrites,
      local: localStorage.length,
      session: sessionStorage.length,
      cookie: document.cookie,
      databases: (await indexedDB.databases()).length,
    }));
    expect(state).toEqual({ writes: [], local: 0, session: 0, cookie: "", databases: 0 });
  });
});
