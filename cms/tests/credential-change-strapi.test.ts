import { describe, expect, it } from "vitest";
import { refuseTokensFromBeforeCredentialChanges } from "../protected/src/credential-change/credential-change";
import {
  INITIAL_PASSWORD_STAMP,
  passwordStampOf,
} from "../protected/src/credential-change/password-stamp";
import emailExtension from "../protected/src/extensions/email/strapi-server";
import {
  claimsOf,
  strapiAccounts,
  tokenOf,
  USER,
  type Mode,
  type StrapiAccounts,
} from "./strapi-accounts";

// Strapi's users-permissions tokens are stateless: one issued before a password change, a reset or
// a change of address would work until it expires. cms/protected keeps, in Strapi's core store, a
// random generation of each account's credentials, renewed with them, and refuses as an invalid
// token every token of another, as strapi-php ends every session then (cms/protected/README.md); in
// refresh mode it ends the account's sessions, wherever the change was made. What a sign-in beside
// a change gets is in credential-change-interleavings.test.ts. Against an in-memory Strapi.

const ADDRESS = "user1@example.com";
const GENERATION = /^[0-9a-f]{32}$/;

const setUp = (mode?: Mode) => {
  const fake = strapiAccounts(mode);
  refuseTokensFromBeforeCredentialChanges(fake.strapi);
  fake.account(1);
  fake.account(2);
  return fake;
};

const generationOf = (fake: StrapiAccounts, id: number) => fake.stored("credential-changes", id);

/** What a request is answered with, or a failure where the request was refused. */
const given = <T>(answer: T | undefined): T => {
  if (answer === undefined) throw new Error("the request was refused");
  return answer;
};

describe("tokens from before an account's last change of credentials, on Strapi", () => {
  it("refuses a token issued before a password change as an invalid one, whenever it was issued", async () => {
    const fake = setUp();
    const { jwt } = given(await fake.signIn(ADDRESS, "old"));
    // As a process whose clock is ahead issues one.
    const ahead = tokenOf({ id: 1, iat: Math.floor(Date.now() / 1000) + 3600 });
    await expect(fake.ask(jwt)).resolves.toMatchObject({ id: 1 });
    await expect(fake.ask(ahead)).resolves.toMatchObject({ id: 1 });
    await fake.writePassword(1, "new");
    await expect(fake.ask(jwt)).rejects.toThrow("Invalid token.");
    await expect(fake.ask(ahead)).rejects.toThrow("Invalid token.");
  });

  it("answers a password change with a token that works at once, and refuses the one it was asked with", async () => {
    const fake = setUp();
    const { jwt } = given(await fake.signIn(ADDRESS, "old"));
    const changed = given(await fake.changePassword(1, "old", "new"));
    expect(claimsOf(changed.jwt)).toMatchObject({ id: 1, generation: generationOf(fake, 1) });
    await expect(fake.ask(changed.jwt)).resolves.toMatchObject({ id: 1 });
    await expect(fake.ask(jwt)).rejects.toThrow("Invalid token.");
    // A sign-in right after, in the same second, works too.
    const { jwt: next } = given(await fake.signIn(ADDRESS, "new"));
    await expect(fake.ask(next)).resolves.toMatchObject({ id: 1 });
    expect(await fake.signIn(ADDRESS, "old")).toBeUndefined();
  });

  it("holds the account's generation for the request that made the change alone", async () => {
    const fake = setUp();
    const [own, others] = await fake.asRequest(async () => {
      await fake.edit(1, { password: "new" });
      return [fake.issue({ id: 1 }), fake.issue({ id: 2 })] as const;
    });
    expect(claimsOf(own).generation).toBe(generationOf(fake, 1));
    expect(claimsOf(others)).not.toHaveProperty("generation");
    // Issued by a request that checked nothing, or by none.
    const unchecked = await fake.asRequest(() => Promise.resolve(fake.issue({ id: 1 })));
    await expect(fake.ask(unchecked)).rejects.toThrow("Invalid token.");
    await expect(fake.ask(fake.issue({ id: 1 }))).rejects.toThrow("Invalid token.");
  });

  it("issues a token of an account given with a toJSON of its own from what that answers", async () => {
    const fake = setUp();
    const token = await fake.asRequest(async () => {
      await fake.edit(1, { password: "new" });
      return fake.issue({ id: 1, secret: "kept out", toJSON: () => ({ id: 1 }) });
    });
    expect(claimsOf(token)).toMatchObject({ id: 1, generation: generationOf(fake, 1) });
    expect(claimsOf(token)).not.toHaveProperty("secret");
  });

  it("refuses the token a change answered with once a second change follows", async () => {
    const fake = setUp();
    const first = given(await fake.changePassword(1, "old", "new"));
    const second = given(await fake.changePassword(1, "new", "newer"));
    await expect(fake.ask(first.jwt)).rejects.toThrow("Invalid token.");
    await expect(fake.ask(second.jwt)).resolves.toMatchObject({ id: 1 });
  });

  it("renews a generation for a password or another address, not for the same address in another case, nor other writes", async () => {
    const fake = setUp();
    const { jwt } = given(await fake.signIn(ADDRESS, "old"));
    await fake.updateUser(1, { email: "USER1@example.com", blocked: false, username: "one" });
    await fake.updateUser(1, { resetPasswordToken: "abc" });
    await fake.updateUser(1, { confirmed: true, confirmationToken: null });
    expect(generationOf(fake, 1)).toBeUndefined();
    await expect(fake.ask(jwt)).resolves.toMatchObject({ id: 1 });

    const seen = new Set<unknown>();
    for (const data of [
      { email: "moved@example.com", confirmed: true },
      { password: "hashed:new:1" },
      { resetPasswordToken: null, password: "hashed:reset:1" },
    ]) {
      await fake.updateUser(1, data);
      expect(generationOf(fake, 1)).toMatch(GENERATION);
      expect(seen.has(generationOf(fake, 1)), JSON.stringify(data)).toBe(false);
      seen.add(generationOf(fake, 1));
    }
    await expect(fake.ask(jwt)).rejects.toThrow("Invalid token.");
    const { jwt: other } = given(await fake.signIn("user2@example.com", "old"));
    await expect(fake.ask(other)).resolves.toMatchObject({ id: 2 });
  });

  it("refuses every token from before a change an earlier version stamped with its second", async () => {
    const fake = setUp();
    fake.store("credential-changes", 1, 1_766_145_600);
    await expect(fake.ask(tokenOf({ id: 1, iat: 1_766_145_601 }))).rejects.toThrow(
      "Invalid token.",
    );
    const { jwt } = given(await fake.signIn(ADDRESS, "old"));
    await expect(fake.ask(jwt)).resolves.toMatchObject({ id: 1 });
  });

  it.each(["legacy-support", "refresh"] as const)(
    "reads nothing for a request without a token or with one Strapi refuses, and one thing more for the rest, in %s",
    async (mode) => {
      const fake = setUp(mode);
      const { jwt } = given(await fake.signIn(ADDRESS, "old"));
      fake.queries();
      await expect(fake.ask()).resolves.toBeNull();
      await expect(fake.ask(tokenOf({ id: 1, userId: "1" }, "forged"))).rejects.toThrow(
        "Invalid token.",
      );
      expect(fake.queries()).toEqual([]);
      await fake.ask(jwt);
      expect(fake.queries()).toEqual(
        mode === "refresh" ? ["read user", "read session"] : ["get credential-changes"],
      );
    },
  );

  it("takes a token only while its session is open in refresh mode", async () => {
    const fake = setUp("refresh");
    const before = given(await fake.signIn(ADDRESS, "old"));
    await expect(fake.ask(before.jwt)).resolves.toEqual({ id: 1 });
    const changed = given(await fake.changePassword(1, "old", "new"));
    await expect(fake.ask(before.jwt)).rejects.toThrow("Invalid token.");
    expect(await fake.refresh(before.refreshToken ?? "")).toBeUndefined();
    await expect(fake.ask(changed.jwt)).resolves.toEqual({ id: 1 });
    const refreshed = given(await fake.refresh(changed.refreshToken ?? ""));
    await expect(fake.ask(refreshed.jwt)).resolves.toEqual({ id: 1 });
    // A token that names no session is none of users-permissions'.
    await expect(fake.ask(tokenOf({ userId: "1", type: "access" }))).rejects.toThrow(
      "Invalid token.",
    );
  });

  it("ends the account's sessions in refresh mode once a change of credentials is written, wherever it is made", async () => {
    const fake = setUp("refresh");
    const owners = () => fake.sessions().map((session) => session.userId);
    given(await fake.signIn(ADDRESS, "old"));
    given(await fake.signIn("user2@example.com", "old"));
    await fake.updateUser(1, { email: "USER1@example.com", blocked: false });
    expect(owners()).toEqual(["1", "2"]);
    // As the Content Manager writes: no controller of users-permissions around it.
    await fake.writePassword(1, "set-by-an-administrator");
    expect(owners()).toEqual(["2"]);
    await fake.updateUser(2, { email: "moved@example.com" });
    expect(owners()).toEqual([]);
  });

  it("leaves the sessions of Strapi's other origins, and the rest of its session manager, alone", () => {
    const fake = strapiAccounts("refresh");
    const manager = fake.strapi.sessionManager as unknown as {
      (origin: string): unknown;
      hasOrigin: () => boolean;
    };
    refuseTokensFromBeforeCredentialChanges(fake.strapi);
    const wrapped = fake.strapi.sessionManager as unknown as typeof manager;
    expect(wrapped("admin")).toBe(manager("admin"));
    expect(wrapped("users-permissions")).not.toBe(manager("users-permissions"));
    expect(wrapped.hasOrigin()).toBe(true);
    expect(wrapped.hasOrigin).toBe(manager.hasOrigin);
  });

  it("forgets an account's generation when the account is deleted", async () => {
    const fake = setUp();
    await fake.writePassword(1, "new");
    await fake.writePassword(2, "new");
    const { jwt } = given(await fake.signIn(ADDRESS, "new"));
    await fake.removeUser(1);
    expect([generationOf(fake, 1), typeof generationOf(fake, 2)]).toEqual([undefined, "string"]);
    // An account made again with its id takes no token of the one before.
    fake.account(1);
    await expect(fake.ask(jwt)).rejects.toThrow("Invalid token.");
    const { jwt: own } = given(await fake.signIn(ADDRESS, "old"));
    await expect(fake.ask(own)).resolves.toMatchObject({ id: 1 });
  });

  it("changes no credentials when their generation cannot be renewed first", async () => {
    const fake = setUp();
    fake.failNextWrite((key) => key.includes("credential-changes"));
    await expect(fake.writePassword(1, "new")).rejects.toThrow(TypeError);
    expect(fake.user(1)?.password).toBe("hashed:old:0");
    expect(await passwordStampOf(fake.strapi, "1")).toEqual({
      value: INITIAL_PASSWORD_STAMP,
      settled: true,
    });
  });

  it("logs a change it could not mark after the write, naming the account alone, and still ends its sessions", async () => {
    const fake = setUp("refresh");
    given(await fake.signIn(ADDRESS, "old"));
    let renewals = 0;
    fake.failNextWrite((key) => key.includes("credential-changes") && (renewals += 1) === 2);
    await expect(fake.updateUser(1, { email: "moved@example.com" })).rejects.toThrow(TypeError);
    expect(fake.sessions()).toEqual([]);
    expect(fake.errors).toEqual([
      "The credentials of account 1 were written, but could not be marked as changed after it " +
        "(TypeError): a sign-in checked during the write may keep its token until its password " +
        "is written again",
    ]);
  });
});

// A pending change of address is valid only while the account's password is the one it was asked
// with (email-changes.ts). The change keeps the account's password stamp, a random value renewed
// whenever the password is written, so that nothing computed from the password's hash is kept or
// compared.
describe("an account's password stamp, on Strapi", () => {
  const stampOf = async (fake: StrapiAccounts, id: number) =>
    (await passwordStampOf(fake.strapi, String(id))).value;
  const settledOf = async (fake: StrapiAccounts, id: number) =>
    (await passwordStampOf(fake.strapi, String(id))).settled;

  it("is the initial stamp until the password is first written, and nothing is stored to read it", async () => {
    const fake = setUp();
    expect(await stampOf(fake, 1)).toBe(INITIAL_PASSWORD_STAMP);
    expect(INITIAL_PASSWORD_STAMP).toMatch(/^0{64}$/);
    expect(await settledOf(fake, 1)).toBe(true);
    expect(fake.stored("password-stamps", 1)).toBeUndefined();
  });

  it("is renewed, at random, by every write of the password wherever it is made: a change, a reset, an administrator's", async () => {
    const fake = setUp();
    const seen = new Set<string>([await stampOf(fake, 1)]);
    for (const data of [
      { password: "changed" },
      { resetPasswordToken: null, password: "reset" },
      { password: "set-by-an-administrator", blocked: false },
      { password: "changed" },
    ]) {
      await fake.updateUser(1, data);
      const stamp = await stampOf(fake, 1);
      expect(stamp).toMatch(/^[0-9a-f]{64}$/);
      expect(seen.has(stamp), JSON.stringify(data)).toBe(false);
      expect(await settledOf(fake, 1)).toBe(true);
      seen.add(stamp);
    }
    expect(await stampOf(fake, 2)).toBe(INITIAL_PASSWORD_STAMP);
  });

  it("is unsettled before the password is written, and renewed, settled, once it is", async () => {
    const fake = setUp();
    const params = { where: { id: 1 }, data: { password: "new" } };
    const state = {};
    await fake.subscriber()?.beforeUpdate?.({ params, state });
    const writing = await stampOf(fake, 1);
    expect(writing).not.toBe(INITIAL_PASSWORD_STAMP);
    expect(await settledOf(fake, 1)).toBe(false);
    await fake.subscriber()?.afterUpdate?.({ params, state, result: { id: 1 } });
    expect(await stampOf(fake, 1)).toMatch(/^[0-9a-f]{64}$/);
    expect(await stampOf(fake, 1)).not.toBe(writing);
    expect(await settledOf(fake, 1)).toBe(true);
  });

  it("stays unsettled when the write fails, so no change asked for meanwhile is ever confirmed", async () => {
    const fake = setUp();
    await fake.updateUser(1, { password: "new" });
    const params = { where: { id: 1 }, data: { password: "newer" } };
    // The query engine runs no afterUpdate for a write that throws.
    await fake.subscriber()?.beforeUpdate?.({ params, state: {} });
    expect(await settledOf(fake, 1)).toBe(false);
    await fake.updateUser(1, { email: "moved@example.com" });
    expect(await settledOf(fake, 1)).toBe(false);
    await fake.updateUser(1, { password: "newer" });
    expect(await settledOf(fake, 1)).toBe(true);
  });

  it("logs a settled stamp it could not write, naming the account alone, and fails the update as before", async () => {
    const fake = setUp();
    fake.failNextWrite(
      (_key, row) => (row?.value as { settled?: unknown } | undefined)?.settled === true,
    );
    await expect(fake.updateUser(1, { password: "new" })).rejects.toThrow(TypeError);
    expect(fake.user(1)?.password).toBe("new");
    expect(await settledOf(fake, 1)).toBe(false);
    expect(fake.errors).toEqual([
      "The credentials of account 1 were written, but could not be marked as changed after it " +
        "(TypeError): a sign-in checked during the write may keep its token, and its changes of " +
        "address cannot be confirmed, until its password is written again",
    ]);
  });

  it("stays through a change of address and every other write", async () => {
    const fake = setUp();
    await fake.updateUser(1, { password: "new" });
    const stamp = await stampOf(fake, 1);
    await fake.updateUser(1, { email: "moved@example.com", confirmed: true });
    await fake.updateUser(1, { resetPasswordToken: "abc", username: "one" });
    await fake.updateUser(1, { password: null });
    expect(await stampOf(fake, 1)).toBe(stamp);
  });

  it("is forgotten with the account", async () => {
    const fake = setUp();
    await fake.updateUser(1, { password: "new" });
    await fake.updateUser(2, { password: "new" });
    await fake.removeUser(1);
    expect(fake.stored("password-stamps", 1)).toBeUndefined();
    expect(fake.stored("password-stamps", 2)).toBeDefined();
    expect(await stampOf(fake, 1)).toBe(INITIAL_PASSWORD_STAMP);
  });
});

describe("the email plugin's extension", () => {
  it("sets the check up at bootstrap, after the plugin's own bootstrap", async () => {
    const fake = strapiAccounts();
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
