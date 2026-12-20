import { afterEach, describe, expect, it } from "vitest";
import type { IdentityClientOptions } from "../identity-client.ts";
import { IdentityError } from "../identity-error.ts";
import { createManualClock } from "../testing/manual-clock.ts";
import {
  createBrowser,
  disposeTabs,
  freshAccount,
  linkParameter,
  liveBackend,
  openTab,
  PASSWORD,
  post,
  settledMailsTo,
  SKIP_NOTE,
  type LiveBackend,
} from "./live-backend.ts";

const backend = liveBackend ?? ({} as LiveBackend);
const REFRESH_COOKIE = "strapi_up_refresh";
const NEW_PASSWORD = "another correct horse battery";

const rejection = async (promise: Promise<unknown>): Promise<IdentityError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof IdentityError) return error;
    throw error;
  }
  throw new Error("expected a rejection");
};

/** An account registered straight on the server (confirmed where confirmation is off). */
const registered = async (label: string, server = backend.servers.main) => {
  const account = freshAccount(label);
  const answer = await post(server, "/api/auth/local/register", account);
  expect(answer.status).toBe(200);
  return account;
};

/** A browser whose tab signed in with the refresh cookie. */
const signedIn = async (label: string) => {
  const account = await registered(label);
  const browser = createBrowser(backend);
  const tab = openTab(backend.servers.main, browser);
  await tab.signIn({ identifier: account.email, password: account.password });
  return { account, browser, tab };
};

afterEach(disposeTabs);

describe.skipIf(liveBackend === undefined)(
  `the SDK against strapi-php ${liveBackend === undefined ? SKIP_NOTE : ""}`,
  () => {
    describe("without email confirmation", () => {
      it("registers and is signed in at once, its refresh token kept in memory", async () => {
        const browser = createBrowser(backend);
        const tab = openTab(backend.servers.main, browser);
        const account = freshAccount("register");
        const result = await tab.register(account);
        expect(result).toMatchObject({ outcome: "signed-in", user: { email: account.email } });
        expect(tab.getState()).toMatchObject({ status: "signed-in" });
        expect((await tab.currentUser()).username).toBe(account.username);
        // users-permissions answers a registration in the body, so no cookie: a reload ends it.
        expect(browser.jar.get(REFRESH_COOKIE)).toBeUndefined();
      });

      it("signs in and reads the current user, with the refresh cookie HttpOnly, Secure, Strict under /api/auth", async () => {
        const before = Date.now();
        const { account, browser, tab } = await signedIn("signin");
        expect(tab.getState()).toMatchObject({
          status: "signed-in",
          user: { email: account.email, username: account.username, confirmed: true },
        });
        expect((await tab.currentUser()).email).toBe(account.email);
        const cookie = browser.jar.get(REFRESH_COOKIE);
        expect(cookie).toMatchObject({
          path: "/api/auth",
          secure: true,
          httpOnly: true,
          sameSite: "strict",
          hostOnly: true,
        });
        // The session's absolute lifespan, CAMIS_MAX_REFRESH_TOKEN_LIFESPAN (30 days by default).
        const days = ((cookie?.expiresAt ?? 0) - before) / 86_400_000;
        expect(days).toBeGreaterThan(29.9);
        expect(days).toBeLessThan(30.1);
      });

      it("restores the session from the refresh cookie in a fresh client, as after a reload", async () => {
        const { account, browser } = await signedIn("restore");
        const reloaded = openTab(backend.servers.main, browser);
        expect(await reloaded.restore()).toMatchObject({
          status: "signed-in",
          user: { email: account.email },
        });
        const elsewhere = openTab(backend.servers.main, createBrowser(backend));
        expect(await elsewhere.restore()).toMatchObject({ status: "signed-out" });
      });

      it("reads no profile for an account that has none", async () => {
        const { tab } = await signedIn("profile");
        expect(await tab.getProfile()).toBeNull();
      });

      it("saves a new profile, owned by the session's account, and updates it", async () => {
        const { tab } = await signedIn("profile-save");
        const created = await tab.saveProfile({ displayName: "Ada", bio: null, locale: "en" });
        expect(created).toMatchObject({ displayName: "Ada", bio: null, locale: "en" });
        const updated = await tab.saveProfile({ displayName: "Ada L.", timezone: "Europe/London" });
        expect(updated).toMatchObject({ documentId: created.documentId, displayName: "Ada L." });
        expect(await tab.getProfile()).toMatchObject({ displayName: "Ada L." });
      });

      it("changes the password: the session goes on, the old password fails, the new one works", async () => {
        const { account, tab } = await signedIn("change");
        await tab.changePassword({
          currentPassword: account.password,
          password: NEW_PASSWORD,
          passwordConfirmation: NEW_PASSWORD,
        });
        expect(tab.getState()).toMatchObject({ status: "signed-in" });
        expect((await tab.currentUser()).email).toBe(account.email);
        const other = openTab(backend.servers.main, createBrowser(backend));
        expect(
          (await rejection(other.signIn({ identifier: account.email, password: account.password })))
            .code,
        ).toBe("invalid-credentials");
        await other.signIn({ identifier: account.email, password: NEW_PASSWORD });
      });

      it("refuses a password change with a wrong current password as invalid-credentials", async () => {
        const { tab } = await signedIn("change-wrong");
        const error = await rejection(
          tab.changePassword({
            currentPassword: "not the password",
            password: NEW_PASSWORD,
            passwordConfirmation: NEW_PASSWORD,
          }),
        );
        expect(error.code).toBe("invalid-credentials");
        expect(tab.getState()).toMatchObject({ status: "signed-in" });
      });

      it("resets a forgotten password with the code from the mail, and signs in", async () => {
        const account = await registered("reset");
        const tab = openTab(backend.servers.main, createBrowser(backend));
        expect(await tab.requestPasswordReset({ email: account.email })).toEqual({
          outcome: "accepted",
        });
        const code = await linkParameter(backend, account.email, "code");
        const user = await tab.resetPassword({
          code,
          password: NEW_PASSWORD,
          passwordConfirmation: NEW_PASSWORD,
        });
        expect(user.email).toBe(account.email);
        expect(tab.getState()).toMatchObject({ status: "signed-in" });
        const again = await rejection(
          tab.resetPassword({ code, password: PASSWORD, passwordConfirmation: PASSWORD }),
        );
        expect(again.code).toBe("invalid-credentials");
      });

      it("accepts a reset request for an unknown address the same way, and sends no mail", async () => {
        const unknown = freshAccount("nobody").email;
        const tab = openTab(backend.servers.main, createBrowser(backend));
        expect(await tab.requestPasswordReset({ email: unknown })).toEqual({ outcome: "accepted" });
        expect(await settledMailsTo(backend, unknown)).toEqual([]);
      });

      it("lists the account's sessions with this one current, and revokes another", async () => {
        // The registration opened a session too, on a device of its own.
        const { account, tab } = await signedIn("sessions");
        const before = await tab.listSessions();
        expect(before).toHaveLength(2);
        expect(before[0]?.current).toBe(true);
        expect(before.filter((session) => session.current)).toHaveLength(1);
        const phone = createBrowser(backend);
        const phoneTab = openTab(backend.servers.main, phone);
        await phoneTab.signIn({ identifier: account.email, password: account.password });
        const after = await tab.listSessions();
        expect(after).toHaveLength(3);
        const phoneSession = after.find((session) => !before.some((old) => old.id === session.id));
        expect(phoneSession?.current).toBe(false);
        await tab.revokeSession(phoneSession?.id ?? "");
        expect((await tab.listSessions()).map((session) => session.id)).toEqual(
          before.map((session) => session.id),
        );
        expect((await rejection(phoneTab.currentUser())).code).toBe("unauthorized");
        expect(await openTab(backend.servers.main, phone).restore()).toMatchObject({
          status: "signed-out",
        });
      });

      it("signs out: the server session ends, the cookie is cleared, and a reload stays signed out", async () => {
        const { browser, tab } = await signedIn("signout");
        expect(await tab.signOut()).toEqual({ outcome: "signed-out" });
        expect(tab.getState()).toMatchObject({ status: "signed-out" });
        expect(browser.jar.get(REFRESH_COOKIE)).toBeUndefined();
        expect(await openTab(backend.servers.main, browser).restore()).toMatchObject({
          status: "signed-out",
        });
      });

      it("signs out everywhere: every browser's session ends", async () => {
        const { account, tab } = await signedIn("everywhere");
        const laptop = createBrowser(backend);
        const laptopTab = openTab(backend.servers.main, laptop);
        await laptopTab.signIn({ identifier: account.email, password: account.password });
        expect(await tab.signOut({ everywhere: true })).toEqual({ outcome: "signed-out" });
        expect((await rejection(laptopTab.currentUser())).code).toBe("unauthorized");
        expect(await openTab(backend.servers.main, laptop).restore()).toMatchObject({
          status: "signed-out",
        });
      });

      it("refuses a wrong password and an unknown account with the same error", async () => {
        const account = await registered("wrong");
        const wrong = await rejection(
          openTab(backend.servers.main, createBrowser(backend)).signIn({
            identifier: account.email,
            password: "not the password",
          }),
        );
        const unknown = await rejection(
          openTab(backend.servers.main, createBrowser(backend)).signIn({
            identifier: freshAccount("nobody").email,
            password: "not the password",
          }),
        );
        const seen = (error: IdentityError) => ({
          code: error.code,
          message: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
          fields: error.fields,
        });
        expect(wrong.code).toBe("invalid-credentials");
        expect(seen(unknown)).toEqual(seen(wrong));
      });
    });

    describe("with access tokens that outlive no request", () => {
      const server = () => backend.servers.shortLived;
      const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

      /** A tab signed in on the short-lived server, every answer it gets recorded. */
      const recordedTab = async (label: string, options: Partial<IdentityClientOptions> = {}) => {
        const account = await registered(label, server());
        const browser = createBrowser(backend);
        const answers: { path: string; status: number }[] = [];
        const recording: typeof fetch = async (input, init) => {
          const response = await browser.fetch(input, init);
          answers.push({
            path: new URL(input instanceof Request ? input.url : input).pathname,
            status: response.status,
          });
          return response;
        };
        const tab = openTab(server(), browser, { fetch: recording, ...options });
        await tab.signIn({ identifier: account.email, password: account.password });
        const first = browser.jar.get(REFRESH_COOKIE)?.value;
        expect(first).toBeDefined();
        answers.length = 0;
        return { account, browser, answers, tab, first };
      };

      it("schedules the refresh by the server's expiresIn, not the configured lifetime, rotating the cookie", async () => {
        // The configured 600 seconds would wait ten minutes; the server says 2, so the client
        // refreshes at its 5-second floor.
        const { account, browser, tab, first } = await recordedTab("refresh", {
          accessTokenLifetimeSeconds: 600,
        });
        await pause(6_000);
        const second = browser.jar.get(REFRESH_COOKIE)?.value;
        expect(second).toBeDefined();
        expect(second).not.toBe(first);
        expect(tab.getState()).toMatchObject({ status: "signed-in" });
        expect((await tab.currentUser()).email).toBe(account.email);
        // The rotated-away token cannot be used again.
        const replay = await fetch(`${server().url}/api/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: first }),
        });
        expect(replay.status).toBe(401);
      });

      it("never sends an access token it knows has expired: it refreshes first", async () => {
        const { account, answers, tab } = await recordedTab("expired");
        await pause((server().accessTokenLifetimeSeconds + 1) * 1000);
        expect((await tab.currentUser()).email).toBe(account.email);
        // Refreshed, then the user read twice: once to check the refreshed session is still this
        // tab's user (the cookie is the browser's, and another tab may have signed in as someone
        // else since), then the request itself.
        expect(answers).toEqual([
          { path: "/api/auth/refresh", status: 200 },
          { path: "/api/users/me", status: 200 },
          { path: "/api/users/me", status: 200 },
        ]);
      });

      it("answers a 401 for a token it thought alive by refreshing, rotating the cookie, and retrying", async () => {
        // A clock that stands still: the client takes its token for fresh, as one whose timers
        // were held back (a suspended laptop) would.
        const { account, answers, browser, first, tab } = await recordedTab("stale", {
          clock: createManualClock(Date.now()),
        });
        await pause((server().accessTokenLifetimeSeconds + 1) * 1000);
        expect((await tab.currentUser()).email).toBe(account.email);
        expect(answers).toEqual([
          { path: "/api/users/me", status: 401 },
          { path: "/api/auth/refresh", status: 200 },
          { path: "/api/users/me", status: 200 },
          { path: "/api/users/me", status: 200 },
        ]);
        expect(browser.jar.get(REFRESH_COOKIE)?.value).not.toBe(first);
        expect(tab.getState()).toMatchObject({ status: "signed-in" });
      });
    });

    describe.each([
      ["with email confirmation", "confirmation"],
      ["with email confirmation and accounts shown, as Strapi answers", "disclosing"],
    ] as const)("%s", (_title, name) => {
      const server = () => backend.servers[name];

      it("registers to check-email, refuses sign-in until confirmed, then signs in", async () => {
        const account = freshAccount("confirm");
        const tab = openTab(server(), createBrowser(backend));
        expect(await tab.register(account)).toEqual({ outcome: "check-email" });
        expect(tab.getState()).not.toMatchObject({ status: "signed-in" });
        const early = await rejection(
          tab.signIn({ identifier: account.email, password: account.password }),
        );
        // With accounts hidden, the right password of an account still to be confirmed answers as
        // a wrong one does, so a sign-in tells no one whether the account exists.
        expect(early.code).toBe(
          name === "disclosing" ? "email-not-confirmed" : "invalid-credentials",
        );
        await tab.confirmEmail({
          confirmation: await linkParameter(backend, account.email, "confirmation"),
        });
        const user = await tab.signIn({ identifier: account.email, password: account.password });
        expect(user).toMatchObject({ email: account.email, confirmed: true });
      });

      it("answers a registration the same for a new address, a registered one and a taken username", async () => {
        const taken = freshAccount("taken");
        const first = await openTab(server(), createBrowser(backend)).register(taken);
        const again = await openTab(server(), createBrowser(backend)).register(taken);
        const username = await openTab(server(), createBrowser(backend)).register({
          ...taken,
          email: freshAccount("other").email,
        });
        const fresh = await openTab(server(), createBrowser(backend)).register(
          freshAccount("fresh"),
        );
        expect(first).toEqual({ outcome: "check-email" });
        for (const answer of [again, username, fresh]) expect(answer).toEqual(first);
      });

      it("refuses a username naming another address as a username validation error, or takes it as Strapi does", async () => {
        const account = freshAccount("named");
        const tab = openTab(server(), createBrowser(backend));
        const attempt = tab.register({ ...account, username: freshAccount("elsewhere").email });
        if (server().hideAccountExistence) {
          expect(await rejection(attempt)).toMatchObject({
            code: "validation",
            fields: ["username"],
          });
        } else {
          expect(await attempt).toEqual({ outcome: "check-email" });
        }
      });

      it("answers a resend the same for unconfirmed, confirmed and unknown addresses", async () => {
        const pending = freshAccount("pending");
        const confirmed = freshAccount("confirmed");
        const tab = openTab(server(), createBrowser(backend));
        await tab.register(pending);
        await tab.register(confirmed);
        await tab.confirmEmail({
          confirmation: await linkParameter(backend, confirmed.email, "confirmation"),
        });
        const answers = await Promise.all(
          [pending.email, confirmed.email, freshAccount("nobody").email].map((email) =>
            tab.resendConfirmation({ email }),
          ),
        );
        expect(answers).toEqual([
          { outcome: "accepted" },
          { outcome: "accepted" },
          { outcome: "accepted" },
        ]);
      });

      it("refuses an unknown confirmation token as invalid-credentials", async () => {
        const tab = openTab(server(), createBrowser(backend));
        expect((await rejection(tab.confirmEmail({ confirmation: "f".repeat(40) }))).code).toBe(
          "invalid-credentials",
        );
      });
    });
  },
);
