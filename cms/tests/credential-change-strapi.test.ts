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
// a change of address would work until it expires. cms/protected stamps the account with the second
// its credentials last changed and refuses, as an invalid token, every token issued in or before it,
// as strapi-php ends every session then (cms/protected/README.md). Against an in-memory Strapi.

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
  const waits: number[] = [];
  const users = new Map<number, Row>();
  const reads: Row[] = [];
  let subscriber: CredentialSubscriber | undefined;
  let jwt: CredentialJwtService = {
    getToken(context) {
      const header = context.request?.header?.authorization;
      if (header === undefined) return null;
      const parts = header.split(/\s+/);
      if (parts[0]?.toLowerCase() !== "bearer" || parts.length !== 2) return null;
      return this.verify(parts[1] ?? "");
    },
    async verify(token) {
      const [, payload, signature] = token.split(".");
      if (signature !== "signed" || payload === undefined) throw new Error("Invalid token.");
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Row;
      // In refresh mode users-permissions answers the account's id alone.
      return mode === "refresh" ? { id: claims.userId } : claims;
    },
    issue(payload) {
      return tokenOf({ ...payload, iat: second(clock) });
    },
  };

  const strapi: CredentialStrapiLike = {
    db: {
      lifecycles: {
        subscribe(given) {
          subscriber = given;
        },
      },
      query(uid) {
        if (uid !== USER) throw new Error(`no ${uid} here`);
        return {
          async findOne(params) {
            reads.push(params);
            const where = params.where as { id?: unknown };
            const user = users.get(Number(where.id));
            if (user === undefined) return null;
            const select = params.select as string[] | undefined;
            return select === undefined
              ? { ...user }
              : Object.fromEntries(select.map((name) => [name, user[name] ?? null]));
          },
        };
      },
    },
    get(name) {
      if (name !== "services") throw new Error(`no ${name} here`);
      return {
        extend(uid, extend) {
          if (uid !== JWT) throw new Error(`no ${uid} here`);
          jwt = extend(jwt);
        },
      };
    },
  };

  const time: CredentialClock = {
    now: () => clock,
    async until(at) {
      waits.push(at);
      clock = Math.max(clock, at);
    },
  };

  /** An update as Strapi's query engine runs it: the lifecycles around the write. */
  const update = async (id: number, data: Row): Promise<void> => {
    const event = { model: { uid: USER }, params: { where: { id }, data: { ...data } }, state: {} };
    await subscriber?.beforeUpdate?.(event);
    Object.assign(users.get(id) ?? {}, event.params.data);
    await subscriber?.afterUpdate?.(event);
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
    waits,
    update,
    ask,
    issue: (id: number) => jwt.issue({ id }) as string,
    later: (milliseconds: number) => {
      clock += milliseconds;
    },
    subscriber: () => subscriber,
    account: (id: number, email = `user${String(id)}@example.com`) => {
      users.set(id, { id, email, password: "hashed", credentialsChangedAt: null });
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

  it("answers a password change only once its second is over, so the token it answers with is taken", async () => {
    const fake = setUp();
    await fake.update(1, { password: "new" });
    expect(fake.users.get(1)?.credentialsChangedAt).toBe(
      new Date(second(NOON) * 1000).toISOString(),
    );
    expect(fake.waits).toEqual([(second(NOON) + 1) * 1000]);
    const fresh = fake.issue(1);
    await expect(fake.ask(fresh)).resolves.toMatchObject({ id: 1 });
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
    expect(fake.users.get(1)?.credentialsChangedAt).toBeNull();
    expect(fake.waits).toEqual([]);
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
    expect(fake.reads).toEqual([]);
    await fake.ask(fake.issue(1));
    expect(fake.reads).toEqual([{ where: { id: 1 }, select: ["credentialsChangedAt"] }]);
  });

  it("reads a token's issue time from the token itself, as refresh mode answers the account's id alone", async () => {
    const fake = setUp("refresh");
    const earlier = tokenOf({ userId: 1, type: "access", iat: second(NOON) });
    await fake.update(1, { password: "new" });
    await expect(fake.ask(earlier)).rejects.toThrow("Invalid token.");
    const fresh = tokenOf({ userId: 1, type: "access", iat: second(NOON) + 1 });
    await expect(fake.ask(fresh)).resolves.toEqual({ id: 1 });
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
