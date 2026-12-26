import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { createIdentityClient } from "../../../packages/identity/src/index.ts";
import {
  compiled,
  GOOGLE_PAGE,
  live,
  NEW_PASSWORD,
  PASSWORD,
  startBackend,
  USER,
  type Answer,
  type Backend,
  type Mode,
  type Row,
} from "./backend";

type Browser = ReturnType<Backend["browser"]>;

// What a change of an account's password or address ends, on the generated Strapi project itself: the
// protection camis writes (src/accounts of the generated project), its change of address by a mailed
// link among it (email-change.strapi.test.ts has the rest of that). strapi-php is held to the same by
// protected/tests/Feature/Accounts.

const STAMP = "camis::account-stamp";
const STORE = "strapi::core-store";
const CHANGE = "api::email-change.email-change";
const THEIRS = "someone else's passphrase";
const EARLIER = "the owner's earlier passphrase";

interface Account {
  readonly id: number;
  readonly documentId: string;
  readonly name: string;
  readonly email: string;
  readonly token: string;
}

export const describeAccounts = (mode: Mode): void => {
  describe.skipIf(!live)(`the accounts of the generated Strapi project, ${mode}`, () => {
    let backend: Backend;
    let administrator = "";
    let made = 0;

    beforeAll(async () => {
      backend = await startBackend(mode);
      const answer = await backend.call("POST", "/admin/register-admin", {
        body: {
          firstname: "Ada",
          lastname: "Admin",
          email: "admin@example.test",
          password: "Adm1nistrator",
        },
      });
      administrator = String((answer.body.data as Row).token);
    });
    afterAll(() => backend.stop());

    const accountOf = (answer: Answer): Account => {
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      const user = answer.body.user as Row;
      return {
        id: Number(user.id),
        documentId: String(user.documentId),
        name: String(user.username),
        email: String(user.email),
        token: String(answer.body.jwt),
      };
    };
    const register = async (): Promise<Account> => {
      made += 1;
      const name = `account${String(made)}`;
      const body = { username: name, email: `${name}@example.com`, password: PASSWORD };
      return accountOf(await backend.call("POST", "/api/auth/local/register", { body }));
    };
    const signIn = (identifier: string, password: string, headers: Row = {}): Promise<Answer> =>
      backend.call("POST", "/api/auth/local", { body: { identifier, password }, headers });
    const signsIn = async (identifier: string, password: string): Promise<boolean> =>
      (await signIn(identifier, password)).status === 200;
    const holds = async (token: unknown): Promise<boolean> =>
      (await backend.call("GET", "/api/users/me", { token: String(token) })).status === 200;
    const rowOf = async (id: number): Promise<Row> =>
      (await backend.strapi.db.query(USER).findOne({ where: { id } })) ?? {};
    const changePassword = ({ token }: Account, currentPassword = PASSWORD): Promise<Answer> =>
      backend.call("POST", "/api/auth/change-password", {
        body: {
          currentPassword,
          password: NEW_PASSWORD,
          passwordConfirmation: NEW_PASSWORD,
        },
        token,
      });
    const administratorEdits = ({ documentId }: Account, body: Row): Promise<Answer> =>
      backend.call("PUT", `/content-manager/collection-types/${USER}/${documentId}`, {
        body,
        token: administrator,
      });
    const askForAddress = async (
      account: Account,
      email: string,
      password = PASSWORD,
    ): Promise<string> => {
      const answer = await backend.call("POST", "/api/account/email-change", {
        body: { email, password },
        token: account.token,
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      const text = backend.mails.filter(({ to }) => to === email).at(-1)?.text ?? "";
      return /\?code=([\w-]{43})/.exec(text)?.[1] ?? "";
    };
    const changeOf = ({ id }: Account): Promise<Row | null> =>
      backend.strapi.db.query(CHANGE).findOne({ where: { owner: id } });
    /** An administrator of Strapi's own Editor role: every content type, and no account. */
    const editorToken = async (): Promise<string> => {
      const role = await backend.strapi.db
        .query("admin::role")
        .findOne({ where: { code: "strapi-editor" } });
      const person = { firstname: "Eve", lastname: "Editor" };
      const invited = await backend.call("POST", "/admin/users", {
        body: { ...person, email: "editor@example.test", roles: [role?.id] },
        token: administrator,
      });
      const { registrationToken } = invited.body.data as Row;
      const joined = await backend.call("POST", "/admin/register", {
        body: { registrationToken, userInfo: { ...person, password: "Ed1torOfPages" } },
      });
      return String((joined.body.data as Row).token);
    };
    /** The identity client in a tab of the browser, as the site makes it. */
    const tabOf = (browser: Browser) => {
      const tab = createIdentityClient({
        baseUrl: backend.base,
        fetch: browser.fetch,
        channelName: randomUUID(),
        locks: null,
        onOnline: null,
      });
      onTestFinished(() => {
        tab.dispose();
      });
      return tab;
    };
    const confirmAddress = (token: string, headers: Row = {}): Promise<Answer> =>
      backend.call("POST", "/api/account/email-change/confirm", { body: { token }, headers });

    it.each([
      ["a password", (): Row => ({ password: THEIRS })],
      ["an address", (name: string): Row => ({ email: `${name}@theirs.example` })],
      [
        "a password and an address",
        (name: string): Row => ({ password: THEIRS, email: `${name}@theirs.example` }),
      ],
    ])(
      "an edit setting %s, let in before the owner's new password, never applies after it",
      async (_, edit) => {
        let refused = 0;
        const points = await backend.atEveryPoint(
          async () => {
            const account = await register();
            const copied = accountOf(await signIn(account.email, PASSWORD)).token;
            return { account, copied };
          },
          ({ account, copied }, headers) =>
            backend.call("PUT", `/api/users/${String(account.id)}`, {
              body: edit(account.name),
              token: copied,
              headers,
            }),
          ({ account }) => changePassword(account),
          async ({ subject: { account, copied }, answer, other, point }) => {
            if (other.status !== 200) return;
            const row = await rowOf(account.id);
            const at = `at point ${String(point)}`;
            expect(await signsIn(account.name, NEW_PASSWORD), at).toBe(true);
            expect(await signsIn(account.name, THEIRS), at).toBe(false);
            expect(await holds(copied), at).toBe(false);
            if (answer.status === 200) return;
            refused += 1;
            expect(answer.status, at).toBe(401);
            expect(row.email, at).toBe(account.email);
          },
        );
        expect(refused).toBeGreaterThan(1);
        expect(points).toBeGreaterThanOrEqual(refused);
      },
    );

    // The suite's SQLite compares any value with a number, where PostgreSQL refuses one that is none
    // and would answer 500: here the answer is held to the 401 and the log to nothing of the token,
    // which is not proof that no such value reaches a query.
    it("refuses a forged refresh token whatever account it names, and logs nothing of it", async () => {
      const written: string[] = [];
      const output = [process.stdout, process.stderr].map((stream) => {
        const write = stream.write.bind(stream);
        stream.write = (chunk: unknown, ...rest: never[]) => {
          written.push(String(chunk));
          return write(chunk as string, ...rest);
        };
        return () => {
          stream.write = write;
        };
      });
      const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
      try {
        for (const userId of ["abc", "", "9".repeat(40), "1 OR 1=1", null, { $ne: 1 }, -1]) {
          const refreshToken = `${part({ alg: "HS256", typ: "JWT" })}.${part({ userId, sessionId: "forged-session", type: "refresh" })}.c2lnbmF0dXJl`;
          const answer = await backend.call("POST", "/api/auth/refresh", {
            body: { refreshToken },
          });
          // Without refresh sessions there is no such route's answer: users-permissions' own 404.
          expect(answer.status, JSON.stringify(userId)).toBe(mode === "refresh" ? 401 : 404);
        }
      } finally {
        output.forEach((restore) => {
          restore();
        });
      }
      expect(written.join("")).not.toMatch(/abc|9{20}|OR 1=1|\$ne|forged|select /i);
    });

    it.each([
      [
        "the link of a change of address is followed",
        async (account: Account): Promise<Answer> =>
          confirmAddress(await askForAddress(account, `${account.name}@new.example`)),
      ],
      [
        "an administrator changes the address",
        (account: Account): Promise<Answer> =>
          administratorEdits(account, { email: `${account.name}@new.example` }),
      ],
    ])("a reset code mailed to the old address is refused once %s", async (_, change) => {
      const account = await register();
      const { token } = account;
      const forgotten = await backend.call("POST", "/api/auth/forgot-password", {
        body: { email: account.email },
      });
      expect(forgotten.status).toBe(200);
      const code = String((await rowOf(account.id)).resetPasswordToken);
      expect(code.length).toBeGreaterThan(20);

      expect((await change(account)).status).toBe(200);

      const body = { code, password: THEIRS, passwordConfirmation: THEIRS };
      const reset = await backend.call("POST", "/api/auth/reset-password", { body });
      expect(reset.status).toBe(400);
      expect((await rowOf(account.id)).email).toBe(`${account.name}@new.example`);
      expect(await signsIn(`${account.name}@new.example`, PASSWORD)).toBe(true);
      expect(await holds(token)).toBe(false);
    });

    it("a link followed beside a change of password leaves the account to one of the two", async () => {
      const outcomes = { refused: 0, followed: 0 };
      await backend.atEveryPoint(
        async () => {
          const account = await register();
          return { account, code: await askForAddress(account, `${account.name}@new.example`) };
        },
        ({ code }, headers) => confirmAddress(code, headers),
        ({ account }) => changePassword(account),
        async ({ subject: { account }, answer, other, point }) => {
          const at = `at point ${String(point)}`;
          const { email } = await rowOf(account.id);
          expect([200, 400], at).toContain(answer.status);
          if (answer.status === 200) outcomes.followed += 1;
          else outcomes.refused += 1;
          expect(email, at).toBe(
            answer.status === 200 ? `${account.name}@new.example` : account.email,
          );
          // Followed first, the link ended the session the new password was sent with.
          expect(other.status, at).toBe(answer.status === 200 ? 401 : 200);
          expect(await holds(account.token), at).toBe(false);
        },
      );
      expect(outcomes.refused).toBeGreaterThan(0);
    });

    it("a change of address asked for beside a change of password leaves no link that works", async () => {
      let refused = 0;
      const points = await backend.atEveryPoint(
        register,
        (account, headers) =>
          backend.call("POST", "/api/account/email-change", {
            body: { email: `${account.name}@theirs.example`, password: PASSWORD },
            token: account.token,
            headers,
          }),
        changePassword,
        async ({ subject: account, answer, other, point }) => {
          const at = `at point ${String(point)}`;
          expect(other.status, at).toBe(200);
          expect([200, 400, 401], at).toContain(answer.status);
          if (answer.status !== 200) refused += 1;
          expect(await changeOf(account), at).toBeNull();
          const links = backend.mails
            .filter(({ to }) => to === `${account.name}@theirs.example`)
            .map(({ text }) => /\?code=([\w-]{43})/.exec(text)?.[1] ?? "");
          for (const code of links) expect((await confirmAddress(code)).status, at).toBe(400);
          expect((await rowOf(account.id)).email, at).toBe(account.email);
        },
      );
      expect(refused).toBeGreaterThan(1);
      expect(points).toBeGreaterThan(refused);
    });

    it("a waiting change of address is deleted with any other change of password or address", async () => {
      for (const change of [
        (account: Account) => changePassword(account, EARLIER),
        (account: Account) => administratorEdits(account, { password: NEW_PASSWORD }),
        (account: Account) =>
          administratorEdits(account, { email: `${account.name}@elsewhere.example` }),
      ]) {
        const registered = await register();
        // One change before: the credentials the change waits with have a stamp to renew.
        const renewed = await backend.call("POST", "/api/auth/change-password", {
          body: { currentPassword: PASSWORD, password: EARLIER, passwordConfirmation: EARLIER },
          token: registered.token,
        });
        const account = { ...registered, token: String(renewed.body.jwt) };
        const code = await askForAddress(account, `${account.name}@new.example`, EARLIER);
        expect(await changeOf(account)).not.toBeNull();
        expect((await change(account)).status).toBe(200);
        expect(await changeOf(account)).toBeNull();
        expect((await confirmAddress(code)).status).toBe(400);
        expect((await rowOf(account.id)).email).not.toBe(`${account.name}@new.example`);
      }
    });

    it("no administrator makes a change of address or moves one to another account, and one without rights on accounts sees none", async () => {
      const editor = await editorToken();
      const type = `/content-manager/collection-types/${CHANGE}`;
      const [mallory, victim] = [await register(), await register()];
      const code = await askForAddress(mallory, `${mallory.name}@theirs.example`);
      const waiting = await changeOf(mallory);
      const one = `${type}/${String(waiting?.documentId)}`;
      const body = { owner: { connect: [{ documentId: victim.documentId }] } };

      for (const token of [editor, administrator]) {
        const answers = [
          await backend.call("PUT", one, { body, token }),
          await backend.call("POST", type, { body, token }),
          await backend.call("POST", `${type}/clone/${String(waiting?.documentId)}`, {
            body,
            token,
          }),
        ];
        expect(answers.map(({ status }) => status)).toEqual([403, 403, 403]);
      }
      expect(await changeOf(victim)).toBeNull();
      expect((await backend.call("GET", type, { token: editor })).status).toBe(403);
      expect((await backend.call("GET", type, { token: administrator })).status).toBe(200);

      // Moved past Strapi's API too, a change is the account's that asked for it.
      await backend.strapi.db
        .query(CHANGE)
        .update({ where: { id: waiting?.id }, data: { owner: victim.id } });
      expect((await confirmAddress(code)).status).toBe(400);
      expect((await rowOf(victim.id)).email).toBe(victim.email);
      expect((await rowOf(mallory.id)).email).toBe(mallory.email);
    });

    it.each([
      [
        "by its owner",
        ({ token }: Account): Promise<Answer> =>
          backend.call("DELETE", "/api/users/me", { body: { password: PASSWORD }, token }),
      ],
      [
        "by an administrator",
        ({ documentId }: Account): Promise<Answer> =>
          backend.call("DELETE", `/content-manager/collection-types/${USER}/${documentId}`, {
            token: administrator,
          }),
      ],
    ])(
      "an account deleted %s beside its request leaves no change of address",
      async (_, remove) => {
        const points = await backend.atEveryPoint(
          register,
          ({ name, token }, headers) =>
            backend.call("POST", "/api/account/email-change", {
              body: { email: `${name}@new.example`, password: PASSWORD },
              token,
              headers,
            }),
          remove,
          async ({ subject, answer, other, point }) => {
            const at = `at point ${String(point)}`;
            expect(other.status, at).toBe(200);
            expect(answer.status, at).toBeLessThan(500);
            const left = await backend.strapi.db
              .query(CHANGE)
              .findMany({ where: { newEmail: `${subject.name}@new.example` } });
            expect(left, at).toEqual([]);
          },
        );
        expect(points).toBeGreaterThan(3);
      },
    );

    it.each([
      [
        "an administrator deletes",
        ([account]: readonly Account[]): Promise<Answer> =>
          backend.call(
            "DELETE",
            `/content-manager/collection-types/${USER}/${String(account?.documentId)}`,
            { token: administrator },
          ),
        1,
      ],
      [
        "an administrator deletes with another",
        (accounts: readonly Account[]): Promise<Answer> =>
          backend.call("POST", `/content-manager/collection-types/${USER}/actions/bulkDelete`, {
            body: { documentIds: accounts.map(({ documentId }) => documentId) },
            token: administrator,
          }),
        2,
      ],
      [
        "the query engine deletes in bulk",
        async (accounts: readonly Account[]): Promise<Answer> => {
          await backend.strapi.db
            .query(USER)
            .deleteMany({ where: { id: { $in: accounts.map(({ id }) => id) } } });
          return { status: 200, headers: new Headers(), body: {} };
        },
        2,
      ],
    ])(
      "an account %s takes its waiting change of address along, and no other's",
      async (_, remove, deleted) => {
        const accounts = [await register(), await register(), await register()];
        const addresses = accounts.map(({ name }) => `${name}@new.example`);
        for (const account of accounts) await askForAddress(account, `${account.name}@new.example`);
        // By the address: a change left ownerless is no account's.
        const waiting = async () =>
          (
            await backend.strapi.db
              .query(CHANGE)
              .findMany({ where: { newEmail: { $in: addresses } } })
          )
            .map(({ newEmail }) => newEmail)
            .sort();
        expect(await waiting()).toEqual([...addresses].sort());
        expect((await remove(accounts.slice(0, deleted))).status).toBe(200);
        expect(await waiting()).toEqual(addresses.slice(deleted).sort());
      },
    );

    it("the daily sweep takes the changes of address past their time, and no other", async () => {
      const [late, waiting] = [await register(), await register()];
      await askForAddress(late, `${late.name}@new.example`);
      const code = await askForAddress(waiting, `${waiting.name}@new.example`);
      await backend.strapi.db.query(CHANGE).update({
        where: { owner: late.id },
        data: { expiresAt: new Date(Date.now() - 1000).toISOString() },
      });
      const { jobs } = backend.strapi.get("cron");
      const sweep = jobs.find(({ name }) => name === "camisEmailChangeSweep")?.job;
      const next = sweep?.nextInvocation();
      expect([next?.getHours(), next?.getMinutes()]).toEqual([3, 41]);
      await sweep?.invoke();
      expect(await changeOf(late)).toBeNull();
      expect((await confirmAddress(code)).status).toBe(200);
    });

    it("an address that is only another account's username is no one else's to take", async () => {
      const [asking, following] = [await register(), await register()];
      const named = async (username: string): Promise<void> => {
        const body = { username, email: `x${username}`, password: PASSWORD };
        accountOf(await backend.call("POST", "/api/auth/local/register", { body }));
      };
      await named(`${asking.name}@new.example`);
      expect(await askForAddress(asking, `${asking.name}@new.example`)).toBe("");
      const code = await askForAddress(following, `${following.name}@new.example`);
      await named(`${following.name}@new.example`);
      expect((await confirmAddress(code)).status).toBe(400);
      expect((await rowOf(following.id)).email).toBe(following.email);
    });

    describe("a sign-in with Google", () => {
      // Google's side: a code is good for a token that names the account it was given for.
      const HOSTS = ["www.googleapis.com", "oauth2.googleapis.com"];
      const stand = globalThis.fetch;
      beforeAll(() => {
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          if (!HOSTS.includes(url.hostname)) return stand(input, init);
          if (url.pathname === "/tokeninfo") {
            return Response.json({
              email: url.searchParams.get("access_token"),
              email_verified: true,
            });
          }
          const sent = new URLSearchParams(await new Response(init?.body).text());
          return Response.json({ access_token: sent.get("code") });
        };
      });
      afterAll(() => {
        globalThis.fetch = stand;
      });

      /** The browser goes to Google and back with `email`'s code; the page it ends on. */
      const goes = async (browser: Browser, email: string): Promise<URL> => {
        const start = tabOf(browser).providerSignInUrl("google", { callback: GOOGLE_PAGE });
        const google = await browser.visit(start);
        expect(google.hostname).toBe("accounts.google.com");
        const state = String(google.searchParams.get("state"));
        return browser.visit(
          `/api/connect/google/callback?${new URLSearchParams({ code: email, state }).toString()}`,
        );
      };

      it("signs in an account whose credentials have changed, to a session that holds", async () => {
        const browser = backend.browser();
        const page = await goes(browser, `provided-${mode}@example.com`);
        const identity = tabOf(browser);
        await identity.completeProviderSignIn("google", { search: page.search });
        const { email, id } = await identity.currentUser();
        expect(email).toBe(`provided-${mode}@example.com`);
        const { documentId } = await rowOf(id);
        const moved = `moved-${mode}@example.com`;
        const account = { documentId: String(documentId) } as Account;
        expect((await administratorEdits(account, { email: moved })).status).toBe(200);
        await expect(identity.currentUser()).rejects.toMatchObject({ code: "unauthorized" });

        const again = tabOf(browser);
        await again.completeProviderSignIn("google", {
          search: (await goes(browser, moved)).search,
        });
        expect((await again.currentUser()).id).toBe(id);
      });

      it("is finished by the browser that began it alone, and leaves no token in the page's address", async () => {
        const began = backend.browser();
        const email = `browser-${mode}@example.com`;
        const page = await goes(began, email);
        expect(page.href).toBe(GOOGLE_PAGE);
        // As another's page would have it, with a token of the account it wants it signed in to.
        const other = tabOf(backend.browser());
        await expect(
          other.completeProviderSignIn("google", { search: `?access_token=${email}` }),
        ).rejects.toMatchObject({ code: "invalid-credentials" });
        const identity = tabOf(began);
        await identity.completeProviderSignIn("google", { search: page.search });
        expect((await identity.currentUser()).email).toBe(email);
      });
    });

    describe.runIf(mode === "refresh")("the identity client's sign-out", () => {
      /** The browser, and the access tokens it is given from here on. */
      const recorded = (browser: Browser): { browser: Browser; tokens: string[] } => {
        const tokens: string[] = [];
        const fetch: Browser["fetch"] = async (input, init) => {
          const answer = await browser.fetch(input, init);
          const body = (await answer
            .clone()
            .json()
            .catch(() => ({}))) as Row;
          if (typeof body.jwt === "string") tokens.push(body.jwt);
          return answer;
        };
        return { browser: { ...browser, fetch }, tokens };
      };
      /** An account signed in on two devices, the first refreshed since, with all its tokens. */
      const onTwoDevices = async () => {
        const { email } = await register();
        const device = async () => {
          const { browser, tokens } = recorded(backend.browser());
          const tab = tabOf(browser);
          await tab.signIn({ identifier: email, password: PASSWORD });
          return { reload: () => tabOf(browser).restore(), tab, tokens };
        };
        const [here, there] = [await device(), await device()];
        expect((await here.reload()).status).toBe("signed-in");
        expect([here.tokens.length, there.tokens.length]).toEqual([2, 1]);
        return { here, there };
      };
      const held = (tokens: readonly string[]) => Promise.all(tokens.map(holds));

      it("ends this browser's sign-in, its tokens from before a refresh with it, and no other's", async () => {
        const { here, there } = await onTwoDevices();
        expect(await here.tab.signOut()).toEqual({ outcome: "signed-out" });
        expect(await held(here.tokens)).toEqual([false, false]);
        expect((await here.reload()).status).toBe("signed-out");
        expect(await held(there.tokens)).toEqual([true]);
        expect((await there.reload()).status).toBe("signed-in");
      });

      it.each(["the same account", "another account"])(
        "ends this tab's sign-in though another tab's of %s, never heard of, has the cookie",
        async (whose) => {
          const [mine, other] = [await register(), await register()];
          const { browser, tokens } = recorded(backend.browser());
          // Channels of their own: neither hears of the other's sign-in.
          const [here, there] = [tabOf(browser), tabOf(browser)];
          const as = ({ email }: Account) => ({ identifier: email, password: PASSWORD });
          await here.signIn(as(mine));
          await there.signIn(as(whose === "another account" ? other : mine));
          expect(await held(tokens)).toEqual([true, true]);
          expect(await here.signOut()).toEqual({ outcome: "signed-out" });
          // The one the cookie named goes too: with the cookie cleared nobody could end it.
          expect(await held(tokens)).toEqual([false, false]);
          expect((await tabOf(browser).restore()).status).toBe("signed-out");
          expect(await holds(mine.token)).toBe(true);
        },
      );

      it("ends every sign-in of the account when it is asked for everywhere", async () => {
        const { here, there } = await onTwoDevices();
        expect(await here.tab.signOut({ everywhere: true })).toEqual({ outcome: "signed-out" });
        expect(await held([...here.tokens, ...there.tokens])).toEqual([false, false, false]);
        expect((await there.reload()).status).toBe("signed-out");
      });

      it.each([
        ["everywhere", { scope: "all" }],
        ["here", {}],
      ])("%s is no success while the database fails and a sign-in goes on", async (where, body) => {
        let failed = 0;
        await backend.failingAtEveryPoint(
          async () => {
            const { email } = await register();
            const signedIn = [await signIn(email, PASSWORD), await signIn(email, PASSWORD)];
            const [here = "", there = ""] = signedIn.map((answer) => accountOf(answer).token);
            return { here, there };
          },
          ({ here }, headers) =>
            backend.call("POST", "/api/auth/logout", { body, token: here, headers }),
          async ({ subject: { here, there }, answer, point }) => {
            const at = `at point ${String(point)}`;
            const over = where === "everywhere" ? [here, there] : [here];
            const ended = (await held(over)).every((holding) => !holding);
            if (answer.status < 300) expect(ended, at).toBe(true);
            else failed += 1;
          },
        );
        expect(failed).toBeGreaterThan(0);
      });

      it("of another device, from the list of sessions, ends that one at once", async () => {
        const { here, there } = await onTwoDevices();
        const sessions = await there.tab.listSessions();
        // The registration's, and one of each device.
        expect(sessions).toHaveLength(3);
        expect(sessions.filter(({ current }) => current)).toHaveLength(1);
        const mine = sessions.find(({ current }) => current)?.id;
        for (const { id } of sessions) if (id !== mine) await there.tab.revokeSession(id);
        expect((await there.tab.listSessions()).map(({ id }) => id)).toEqual([mine]);
        expect(await held(here.tokens)).toEqual([false, false]);
        expect((await here.reload()).status).toBe("signed-out");
        expect(await held(there.tokens)).toEqual([true]);
      });
    });

    it("a save of a username and a password ends every session", async () => {
      const account = await register();
      const body = { username: `${account.name}renamed`, password: NEW_PASSWORD };
      const saved = await backend.call("PUT", `/api/users/${String(account.id)}`, {
        body,
        token: account.token,
      });
      expect(saved.status).toBe(200);
      expect(await holds(account.token)).toBe(false);
      expect(await signsIn(body.username, NEW_PASSWORD)).toBe(true);
    });

    it("a sign-in beside the account's deletion opens no session", async () => {
      let refused = 0;
      await backend.atEveryPoint(
        register,
        ({ email }, headers) => signIn(email, PASSWORD, headers),
        ({ documentId }) =>
          backend.call("DELETE", `/content-manager/collection-types/${USER}/${documentId}`, {
            token: administrator,
          }),
        async ({ subject, answer, other, point }) => {
          const at = `at point ${String(point)}`;
          expect(other.status, at).toBe(200);
          expect(answer.status, at).toBeLessThan(500);
          if (answer.status === 200) {
            // Signed in first: its token is of no account now.
            expect(await holds(answer.body.jwt), at).toBe(false);
            return;
          }
          refused += 1;
          const sessions = await backend.strapi.db.query("admin::session").findMany({
            where: { userId: String(subject.id), origin: "users-permissions" },
          });
          // The registration's alone, which goes with nothing: its account is no more.
          expect(sessions, at).toHaveLength(mode === "refresh" ? 1 : 0);
        },
      );
      expect(refused).toBeGreaterThan(1);
    });

    it("takes over the accounts this project kept a generation of before camis kept a stamp", async () => {
      const [changed, untouched] = [await register(), await register()];
      const store = backend.strapi.db.query(STORE);
      const keep = (key: string) => store.create({ data: { key, value: "{}", type: "object" } });
      await keep(`plugin_credential-changes_${String(changed.id)}`);
      await keep(`plugin_password-stamps_${String(changed.id)}`);
      const { replaceOldAccountStamps } = compiled("src/upgrades/account-stamps.js") as {
        replaceOldAccountStamps: (strapi: unknown) => Promise<void>;
      };
      await replaceOldAccountStamps(backend.strapi);

      // A session of "refresh" has a row, which such a change deleted then: those left are good.
      expect(await holds(changed.token)).toBe(mode === "refresh");
      expect(await holds(untouched.token)).toBe(true);
      expect(await signsIn(changed.email, PASSWORD)).toBe(true);
      const stamps = backend.strapi.db.query(STAMP);
      const stamp = await stamps.findOne({ where: { account: changed.id } });
      expect(stamp?.stamp).toMatch(/^[\w-]{22}$/);
      expect(await stamps.findOne({ where: { account: untouched.id } })).toBeNull();
      const old = await store.findMany({ where: { key: { $startsWith: "plugin_" } } });
      expect(old.map(({ key }) => String(key)).filter((key) => /changes|stamps/.test(key))).toEqual(
        [],
      );

      await replaceOldAccountStamps(backend.strapi);
      expect(await stamps.findOne({ where: { account: changed.id } })).toEqual(stamp);
    });
  });
};
