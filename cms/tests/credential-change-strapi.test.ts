import { describe, expect, it } from "vitest";
import {
  refuseTokensFromBeforeCredentialChanges,
  type CredentialClock,
  type CredentialJwtService,
  type CredentialStrapiLike,
  type CredentialSubscriber,
} from "../protected/src/credential-change/credential-change";
import emailExtension from "../protected/src/extensions/email/strapi-server";

// Strapi's users-permissions tokens are stateless: one issued before a password change, a reset or
// a change of address would work until it expires. cms/protected keeps, in Strapi's core store, the
// second an account's credentials last changed and refuses, as an invalid token, every token issued
// in or before it, as strapi-php ends every session then (cms/protected/README.md). The token the
// change itself answers with is taken at once, with no wait: in legacy-support it is issued for the
// second after, in refresh mode its session is the only one left. Against an in-memory Strapi.

const USER = "plugin::users-permissions.user";
const JWT = "plugin::users-permissions.jwt";
const NOON = Date.parse("2026-12-19T12:00:00.000Z");

type Row = Record<string, unknown>;

const base64url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token as users-permissions issues one: its payload readable, its signature checked by verify. */
const tokenOf = (payload: Row, signature = "signed"): string =>
  `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url(payload)}.${signature}`;

const second = (time: number): number => Math.floor(time / 1000);

const fakeStrapi = (mode: "legacy-support" | "refresh" = "legacy-support") => {
  let clock = NOON + 250;
  const sessions = new Set<string>();
  const sessionChecks: string[] = [];
  const users = new Map<number, Row>();
  const reads: Row[] = [];
  const stored = new Map<string, unknown>();
  const storeReads: string[] = [];
  let subscriber: CredentialSubscriber | undefined;
  let jwt: CredentialJwtService = {
    getToken(context) {
      const header = context.request?.header?.authorization;
      if (header === undefined) return null;
      const parts = header.split(/\s+/);
      if (parts[0]?.toLowerCase() !== "bearer" || parts.length !== 2) return null;
      return this.verify(parts[1] ?? "");
    },
    verify(token) {
      const [, payload, signature] = token.split(".");
      if (signature !== "signed" || payload === undefined) {
        return Promise.reject(new Error("Invalid token."));
      }
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Row;
      // In refresh mode users-permissions answers the account's id alone.
      return Promise.resolve(mode === "refresh" ? { id: claims.userId } : claims);
    },
    issue(payload) {
      // As jsonwebtoken signs: an issue time the payload holds is kept.
      return tokenOf({ ...payload, iat: payload.iat ?? second(clock) });
    },
  };

  const strapi: CredentialStrapiLike = {
    config: {
      get: (key, fallback) => (key === "plugin::users-permissions.jwtManagement" ? mode : fallback),
    },
    sessionManager(origin) {
      expect(origin).toBe("users-permissions");
      return {
        isSessionActive(sessionId) {
          sessionChecks.push(sessionId);
          return Promise.resolve(sessions.has(sessionId));
        },
      };
    },
    db: {
      lifecycles: {
        subscribe(given) {
          // The extension also subscribes to properties' writes (property-name-strapi.test.ts).
          if (given.models.includes(USER)) subscriber = given;
        },
      },
      query(uid) {
        if (uid !== USER) throw new Error(`no ${uid} here`);
        return {
          findOne(params) {
            reads.push(params);
            const where = params.where as { id?: unknown };
            const user = users.get(Number(where.id));
            if (user === undefined) return Promise.resolve(null);
            const select = params.select as string[] | undefined;
            return Promise.resolve(
              select === undefined
                ? { ...user }
                : Object.fromEntries(select.map((name) => [name, user[name] ?? null])),
            );
          },
        };
      },
    },
    store(params) {
      expect(params).toEqual({ type: "plugin", name: "credential-changes" });
      return {
        get({ key }) {
          storeReads.push(key);
          return Promise.resolve(stored.get(key) ?? null);
        },
        set({ key, value }) {
          stored.set(key, value);
          return Promise.resolve();
        },
        delete({ key }) {
          stored.delete(key);
          return Promise.resolve();
        },
      };
    },
    get() {
      return {
        extend(uid, extend) {
          if (uid !== JWT) throw new Error(`no ${uid} here`);
          jwt = extend(jwt);
        },
      };
    },
  };

  const time: CredentialClock = { now: () => clock };

  /** An update as Strapi's query engine runs it: the lifecycles around the write. */
  const update = async (id: number, data: Row): Promise<void> => {
    const event = { model: { uid: USER }, params: { where: { id }, data: { ...data } }, state: {} };
    await subscriber?.beforeUpdate?.(event);
    Object.assign(users.get(id) ?? {}, event.params.data);
  };

  /** A delete as Strapi's query engine runs it: the row gone, then its lifecycle. */
  const remove = async (id: number): Promise<void> => {
    const result = users.get(id);
    users.delete(id);
    await subscriber?.afterDelete?.({ params: { where: { id } }, state: {}, result });
  };

  const ask = (token?: string) =>
    jwt.getToken({
      request: { header: token === undefined ? {} : { authorization: `Bearer ${token}` } },
    });

  return {
    strapi,
    time,
    users,
    reads,
    stored,
    storeReads,
    sessions,
    sessionChecks,
    update,
    remove,
    ask,
    issue: (id: number) => jwt.issue({ id }) as string,
    later: (milliseconds: number) => {
      clock += milliseconds;
    },
    subscriber: () => subscriber,
    account: (id: number, email = `user${String(id)}@example.com`) => {
      users.set(id, { id, email, password: "hashed" });
    },
  };
};

const setUp = (mode?: "legacy-support" | "refresh") => {
  const fake = fakeStrapi(mode);
  refuseTokensFromBeforeCredentialChanges(fake.strapi, fake.time);
  fake.account(1);
  fake.account(2);
  return fake;
};

describe("tokens from before an account's last change of credentials, on Strapi", () => {
  it("refuses a token issued before a password change, or in its second, as an invalid one", async () => {
    const fake = setUp();
    const earlier = fake.issue(1);
    fake.later(500);
    const sameSecond = fake.issue(1);
    await fake.update(1, { password: "new" });
    await expect(fake.ask(earlier)).rejects.toThrow("Invalid token.");
    await expect(fake.ask(sameSecond)).rejects.toThrow("Invalid token.");
  });

  it("answers a password change at once, and takes the token it answers with, issued for the second after", async () => {
    const fake = setUp();
    const before = fake.time.now();
    await fake.update(1, { password: "new" });
    expect(fake.time.now()).toBe(before);
    expect(fake.stored.get("1")).toBe(second(NOON));
    const fresh = fake.issue(1);
    expect(
      JSON.parse(Buffer.from(fresh.split(".")[1] ?? "", "base64url").toString()),
    ).toMatchObject({ id: 1, iat: second(NOON) + 1 });
    await expect(fake.ask(fresh)).resolves.toMatchObject({ id: 1 });
    // Another account's token, issued in that second, keeps its own issue time.
    expect(fake.issue(2)).toBe(tokenOf({ id: 2, iat: second(NOON) }));
    // A second later the issue time is the clock's again.
    fake.later(1000);
    expect(fake.issue(1)).toBe(tokenOf({ id: 1, iat: second(NOON) + 1 }));
  });

  it("refuses the token a change answered with once a second change follows in its second", async () => {
    const fake = setUp();
    await fake.update(1, { password: "new" });
    const first = fake.issue(1);
    await fake.update(1, { resetPasswordToken: null, password: "newer" });
    // The first change's token was issued for the second after it: the stamp moves past it.
    expect(fake.stored.get("1")).toBe(second(NOON) + 1);
    await expect(fake.ask(first)).rejects.toThrow("Invalid token.");
    const later = fake.issue(1);
    expect(later).toBe(tokenOf({ id: 1, iat: second(NOON) + 2 }));
    await expect(fake.ask(later)).resolves.toMatchObject({ id: 1 });
  });

  it("keeps the second itself in refresh mode, whose tokens of that second are told by their session", async () => {
    const fake = setUp("refresh");
    await fake.update(1, { password: "new" });
    await fake.update(1, { password: "newer" });
    expect(fake.stored.get("1")).toBe(second(NOON));
  });

  it("stamps a reset, which writes the password with its code cleared, as a change", async () => {
    const fake = setUp();
    const earlier = fake.issue(1);
    await fake.update(1, { resetPasswordToken: null, password: "new" });
    await expect(fake.ask(earlier)).rejects.toThrow("Invalid token.");
    await expect(fake.ask(fake.issue(1))).resolves.toMatchObject({ id: 1 });
  });

  it("stamps a change of address, not a save of the same address in another case, nor other writes", async () => {
    const fake = setUp();
    const earlier = fake.issue(1);
    await fake.update(1, { email: "USER1@example.com", blocked: false, username: "one" });
    await fake.update(1, { resetPasswordToken: "abc" });
    await fake.update(1, { confirmed: true, confirmationToken: null });
    await fake.update(1, { password: null });
    expect(fake.stored.size).toBe(0);
    await expect(fake.ask(earlier)).resolves.toMatchObject({ id: 1 });

    await fake.update(1, { email: "moved@example.com", confirmed: true });
    await expect(fake.ask(earlier)).rejects.toThrow("Invalid token.");
  });

  it("takes every token of an account whose credentials never changed, and leaves other accounts be", async () => {
    const fake = setUp();
    const other = fake.issue(2);
    await fake.update(1, { password: "new" });
    await expect(fake.ask(other)).resolves.toMatchObject({ id: 2 });
  });

  it("reads nothing for a request without a token, and leaves one Strapi refuses as Strapi answers it", async () => {
    const fake = setUp();
    await expect(fake.ask()).resolves.toBeNull();
    await expect(fake.ask(tokenOf({ id: 1, iat: second(NOON) }, "forged"))).rejects.toThrow(
      "Invalid token.",
    );
    expect([fake.reads, fake.storeReads]).toEqual([[], []]);
    await fake.ask(fake.issue(1));
    expect([fake.reads, fake.storeReads]).toEqual([[], ["1"]]);
  });

  it("reads a token's issue time from the token itself, as refresh mode answers the account's id alone", async () => {
    const fake = setUp("refresh");
    const access = (sessionId: string, iat: number) =>
      tokenOf({ userId: 1, sessionId, type: "access", iat });
    const before = access("old", second(NOON) - 1);
    const sameSecond = access("old", second(NOON));
    await fake.update(1, { password: "new" });
    // Strapi ends the account's sessions on a change and opens one for the token it answers with.
    fake.sessions.add("new");
    await expect(fake.ask(before)).rejects.toThrow("Invalid token.");
    await expect(fake.ask(sameSecond)).rejects.toThrow("Invalid token.");
    await expect(fake.ask(access("new", second(NOON)))).resolves.toEqual({ id: 1 });
    expect(fake.sessionChecks).toEqual(["old", "new"]);
    await expect(fake.ask(access("new", second(NOON) + 1))).resolves.toEqual({ id: 1 });
    expect(fake.sessionChecks).toEqual(["old", "new"]);
  });

  it("forgets an account's change when the account is deleted", async () => {
    const fake = setUp();
    await fake.update(1, { password: "new" });
    await fake.update(2, { password: "new" });
    await fake.remove(1);
    expect([...fake.stored.keys()]).toEqual(["2"]);
  });

  it("refuses a token without an issue time once the account's credentials have changed", async () => {
    const fake = setUp();
    await fake.update(1, { password: "new" });
    await expect(fake.ask(tokenOf({ id: 1 }))).rejects.toThrow("Invalid token.");
  });
});

describe("the email plugin's extension", () => {
  it("sets the check up at bootstrap, after the plugin's own bootstrap", async () => {
    const fake = fakeStrapi();
    const order: string[] = [];
    const plugin = emailExtension({
      bootstrap: () => {
        order.push("email");
      },
    });
    expect(fake.subscriber()).toBeUndefined();
    await plugin.bootstrap?.({ strapi: fake.strapi });
    order.push("checked");
    expect(order).toEqual(["email", "checked"]);
    expect(fake.subscriber()?.models).toEqual([USER]);
  });
});
