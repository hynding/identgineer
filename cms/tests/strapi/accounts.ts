import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalAddress } from "../../protected/src/email-change/email-changes";
import { addressCorpus } from "../email-address-corpus";
import {
  compiled,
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

// What a change of an account's password or address ends, on the generated Strapi project itself: the
// protection camis writes (src/accounts of the generated project) with this project's own change of
// address on top. strapi-php is held to the same by protected/tests/Feature/Accounts.

const STAMP = "camis::account-stamp";
const STORE = "strapi::core-store";
const CHANGE = "api::email-change.email-change";
const THEIRS = "someone else's passphrase";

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
    const changePassword = ({ token }: Account): Promise<Answer> =>
      backend.call("POST", "/api/auth/change-password", {
        body: {
          currentPassword: PASSWORD,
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
    const askForAddress = async (account: Account, email: string): Promise<string> => {
      const answer = await backend.call("POST", "/api/account/email-change", {
        body: { email, password: PASSWORD },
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

    it("a waiting change of address dies with any other change of password or address", async () => {
      for (const change of [
        (account: Account) => changePassword(account),
        (account: Account) => administratorEdits(account, { password: NEW_PASSWORD }),
        (account: Account) =>
          administratorEdits(account, { email: `${account.name}@elsewhere.example` }),
      ]) {
        const account = await register();
        const code = await askForAddress(account, `${account.name}@new.example`);
        expect((await change(account)).status).toBe(200);
        expect((await confirmAddress(code)).status).toBe(400);
        expect((await rowOf(account.id)).email).not.toBe(`${account.name}@new.example`);
      }
    });

    it("an administrator without rights on accounts can neither make a change of address nor move one to another account", async () => {
      const editor = await editorToken();
      const type = `/content-manager/collection-types/${CHANGE}`;
      const [mallory, victim] = [await register(), await register()];
      const code = await askForAddress(mallory, `${mallory.name}@theirs.example`);
      const waiting = await changeOf(mallory);
      const owner = { connect: [{ documentId: victim.documentId }] };

      const answers = [
        await backend.call("PUT", `${type}/${String(waiting?.documentId)}`, {
          body: { owner },
          token: editor,
        }),
        await backend.call("POST", type, { body: { owner }, token: editor }),
        await backend.call("POST", `${type}/clone/${String(waiting?.documentId)}`, {
          body: { owner },
          token: editor,
        }),
      ];
      expect(answers.map(({ status }) => status)).toEqual([400, 400, 400]);
      expect(await changeOf(victim)).toBeNull();
      // Read as before, and cancelled.
      expect((await backend.call("GET", type, { token: editor })).status).toBe(200);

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
          return { status: 200, body: {} };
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

    it("the daily purge takes the changes of address past their time, and no other", async () => {
      const [late, waiting] = [await register(), await register()];
      await askForAddress(late, `${late.name}@new.example`);
      const code = await askForAddress(waiting, `${waiting.name}@new.example`);
      await backend.strapi.db.query(CHANGE).update({
        where: { owner: late.id },
        data: { expiresAt: new Date(Date.now() - 1000).toISOString() },
      });
      const purge = compiled("src/cron/purge-expired-events.js").default as (deps: {
        strapi: unknown;
      }) => Promise<void>;
      await purge({ strapi: backend.strapi });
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

    it("a provider signs in an account whose credentials have changed, to a session that holds", async () => {
      const registry = backend.strapi.plugin("users-permissions").service("providers-registry");
      const { run } = registry;
      // Google's own answer, which only a sign-in with Google gives; camis checks what this returns
      // on the account's side of the call.
      registry.run = ({ query }) =>
        Promise.resolve({ email: query.access_token, username: query.access_token.split("@")[0] });
      const provide = (email: string) =>
        backend.call("GET", `/api/auth/google/callback?access_token=${email}`);
      try {
        const account = accountOf(await provide(`provided-${mode}@example.com`));
        const moved = `moved-${mode}@example.com`;
        expect((await administratorEdits(account, { email: moved })).status).toBe(200);
        expect(await holds(account.token)).toBe(false);
        const again = accountOf(await provide(moved));
        expect(again.id).toBe(account.id);
        expect(await holds(again.token)).toBe(true);
      } finally {
        registry.run = run;
      }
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

    it("keeps a digest of camis' stamp in a waiting change, and nothing the account is signed in by", async () => {
      const account = await register();
      expect((await changePassword(account)).status).toBe(200);
      const { token } = accountOf(await signIn(account.email, NEW_PASSWORD));
      const answer = await backend.call("POST", "/api/account/email-change", {
        body: { email: `${account.name}@new.example`, password: NEW_PASSWORD },
        token,
      });
      expect(answer.status).toBe(200);
      const { stamp } = (await backend.strapi.db
        .query(STAMP)
        .findOne({ where: { account: account.id } })) as { stamp: string };
      const change = await backend.strapi.db
        .query(CHANGE)
        .findOne({ where: { newEmail: `${account.name}@new.example` } });
      expect(change?.passwordStamp).toBe(
        createHash("sha256")
          .update(`${String(account.id)}:${stamp}`)
          .digest("hex"),
      );
    });

    it("checks an address for a change as camis checks one for registration", () => {
      const { storedAddress } = compiled("src/accounts/addresses.js") as {
        storedAddress: (value: unknown) => string | undefined;
      };
      const { addresses } = JSON.parse(
        readFileSync(
          fileURLToPath(new URL("../fixtures/email-address-vectors.json", import.meta.url)),
          "utf8",
        ),
      ) as { addresses: { address: string }[] };
      const values = [...addresses.map(({ address }) => address), ...addressCorpus()];
      const different = values.filter((value) => storedAddress(value) !== normalAddress(value));
      expect(different).toEqual([]);
    });
  });
};
