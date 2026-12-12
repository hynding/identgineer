import { createManualClock } from "@identgineer/identity/testing";
import { describe, expect, it } from "vitest";
import { sequentialIds } from "./ids.ts";
import { ACCOUNTS_PER_PAGE, RESET_CODE_MINUTES } from "./limits.ts";
import { createMockBackend, DEMO_ACCOUNT } from "./mock-backend.ts";
import type { IdSource } from "./ids.ts";
import {
  PASSWORD,
  START,
  envelope,
  fieldError,
  sendThrough,
  setupBackend,
  wireUser,
} from "./test-support.ts";

const REGISTER = "/api/auth/local/register";
const SIGN_IN = "/api/auth/local";
const FORGOT = "/api/auth/forgot-password";
const RESET = "/api/auth/reset-password";
const CHANGE = "/api/auth/change-password";
const TOO_MANY = envelope(429, "RateLimitError", "Too Many Attempts.");
const BAD_LOGIN = envelope(400, "ValidationError", "Invalid identifier or password");

describe("registering", () => {
  it("opens an account and its first session, answering as users-permissions does", async () => {
    const { post } = setupBackend();
    const reply = await post(REGISTER, {
      username: "ada",
      email: "Ada@Example.test",
      password: PASSWORD,
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({
      jwt: "access-token-1",
      refreshToken: "session-1.refresh-secret-1",
      user: wireUser(2, "ada", "ada@example.test"),
      expiresIn: 600,
    });
  });

  it("refuses an address or a username that is taken, in any case, with the same words", async () => {
    const { post } = setupBackend();
    const taken = envelope(400, "ApplicationError", "Email or Username are already taken");
    for (const [username, email] of [
      ["someone", DEMO_ACCOUNT.email.toUpperCase()],
      [DEMO_ACCOUNT.username, "other@example.test"],
      [DEMO_ACCOUNT.email, DEMO_ACCOUNT.email],
    ] as const) {
      const reply = await post(REGISTER, { username, email, password: PASSWORD });
      expect(reply, `${username} ${email}`).toMatchObject({ status: 400, body: taken });
    }
  });

  it("names every field that is missing, in the order users-permissions checks them", async () => {
    const { post } = setupBackend();
    expect((await post(REGISTER, {})).body).toEqual(
      envelope(400, "ValidationError", "3 errors occurred", {
        errors: [
          { path: ["email"], message: "email is a required field", name: "ValidationError" },
          { path: ["username"], message: "username is a required field", name: "ValidationError" },
          { path: ["password"], message: "password is a required field", name: "ValidationError" },
        ],
      }),
    );
  });

  it("refuses a value that is not a string, naming it as yup does", async () => {
    const { post } = setupBackend();
    const reply = await post(REGISTER, { username: "ada", email: "a@b.test", password: 12345 });
    expect(reply.body).toEqual(
      fieldError(
        400,
        "password",
        "password must be a `string` type, but the final value was: `12345`.",
      ),
    );
  });

  it("refuses an address that is not one, and a name or address over 255 characters", async () => {
    const { post } = setupBackend();
    expect(
      (await post(REGISTER, { username: "a", email: "nope", password: PASSWORD })).body,
    ).toEqual(fieldError(400, "email", "email must be a valid email"));
    expect(
      (await post(REGISTER, { username: "x".repeat(256), email: "a@b.test", password: PASSWORD }))
        .body,
    ).toEqual(fieldError(400, "username", "username must be at most 255 characters"));
    expect(
      (
        await post(REGISTER, {
          username: "a",
          email: `${"x".repeat(250)}@b.test`,
          password: PASSWORD,
        })
      ).body,
    ).toEqual(fieldError(400, "email", "email must be at most 255 characters"));
  });

  it("counts a name's characters, not its UTF-16 units", async () => {
    const { post } = setupBackend();
    const name = "😀".repeat(255);
    expect(
      (await post(REGISTER, { username: name, email: "a@b.test", password: PASSWORD })).status,
    ).toBe(200);
  });

  it("counts a password's length in bytes, which is what the hash reads: 72", async () => {
    const { post } = setupBackend();
    const refused = fieldError(400, "password", "Password must be less than 73 bytes");
    expect(
      (await post(REGISTER, { username: "a", email: "a@b.test", password: "é".repeat(37) })).body,
    ).toEqual(refused);
    expect(
      (await post(REGISTER, { username: "a", email: "a@b.test", password: "é".repeat(36) })).status,
    ).toBe(200);
  });

  it("refuses a parameter the route does not read", async () => {
    const { post } = setupBackend();
    const reply = await post(REGISTER, {
      username: "ada",
      email: "ada@example.test",
      password: PASSWORD,
      role: "admin",
      confirmed: true,
    });
    expect(reply.body).toEqual(
      envelope(400, "ValidationError", "Invalid parameters: role, confirmed"),
    );
  });

  it("refuses a username that is another address than the one registering, folded as camis folds it", async () => {
    const { post } = setupBackend();
    const refused = envelope(
      400,
      "ValidationError",
      "username must not be an email address other than the one registering",
    );
    for (const username of ["boss@example.test", "boss＠example.test", " BOSS@EXAMPLE.TEST "]) {
      const reply = await post(REGISTER, {
        username,
        email: "me@example.test",
        password: PASSWORD,
      });
      expect(reply.body, username).toEqual(refused);
    }
    const own = await post(REGISTER, {
      username: " Me@Example.test",
      email: "me@example.test",
      password: PASSWORD,
    });
    expect(own.status).toBe(200);
  });

  it("refuses to register while a session is carried, as a guest route does", async () => {
    const { post, register } = setupBackend();
    const { token } = await register("ada");
    const body = { username: "bob", email: "bob@example.test", password: PASSWORD };
    expect(await post(REGISTER, body, { token })).toMatchObject({
      status: 403,
      body: envelope(403, "ForbiddenError", "Forbidden"),
    });
    expect(await post(REGISTER, body, { token: "forged" })).toMatchObject({
      status: 401,
      body: envelope(401, "UnauthorizedError", "Missing or invalid credentials"),
    });
  });

  it("takes ten registrations a minute", async () => {
    const { clock, post } = setupBackend();
    for (let n = 0; n < 10; n += 1) {
      expect(
        (
          await post(REGISTER, {
            username: `u${String(n)}`,
            email: `u${String(n)}@b.test`,
            password: PASSWORD,
          })
        ).status,
      ).toBe(200);
    }
    const eleventh = await post(REGISTER, {
      username: "u10",
      email: "u10@b.test",
      password: PASSWORD,
    });
    expect(eleventh.status).toBe(429);
    clock.advance(60_000);
    expect(
      (await post(REGISTER, { username: "u10", email: "u10@b.test", password: PASSWORD })).status,
    ).toBe(200);
  });
});

describe("how many accounts the page holds", () => {
  it("refuses a registration past the stated number with a plain message, and says nothing else of it", async () => {
    const { clock, post } = setupBackend();
    for (let n = 1; n < ACCOUNTS_PER_PAGE; n += 1) {
      const reply = await post(REGISTER, {
        username: `user${String(n)}`,
        email: `user${String(n)}@example.test`,
        password: PASSWORD,
      });
      expect(reply.status, String(n)).toBe(200);
      if (n % 5 === 0) clock.advance(60_000);
    }
    const refused = await post(REGISTER, {
      username: "one-too-many",
      email: "many@example.test",
      password: PASSWORD,
    });
    expect(refused).toMatchObject({
      status: 507,
      body: envelope(
        507,
        "InsufficientStorageError",
        `This demo holds at most ${String(ACCOUNTS_PER_PAGE)} accounts. Choose "Start again" to clear them.`,
      ),
    });
    expect(
      (await post(SIGN_IN, { identifier: "many@example.test", password: PASSWORD })).status,
    ).toBe(400);
  });

  it("refuses a registration past the limit before it computes a digest, which costs the page work", async () => {
    const clock = createManualClock(START);
    const salts: string[] = [];
    const counted = sequentialIds();
    const ids: IdSource = {
      next: (kind) => {
        const id = counted.next(kind);
        if (kind === "salt") salts.push(id);
        return id;
      },
    };
    const backend = createMockBackend({ clock, ids });
    const post = (body: unknown) => sendThrough(backend.fetch)("POST", REGISTER, { body });
    for (let n = 1; n < ACCOUNTS_PER_PAGE; n += 1) {
      await post({
        username: `u${String(n)}`,
        email: `u${String(n)}@example.test`,
        password: PASSWORD,
      });
      if (n % 5 === 0) clock.advance(60_000);
    }
    const before = salts.length;
    const refused = await post({
      username: "late",
      email: "late@example.test",
      password: PASSWORD,
    });
    expect(refused.status).toBe(507);
    expect(salts).toHaveLength(before);
  });

  it("says how many places are left, which the page shows when there are none", async () => {
    const { backend, get, post } = setupBackend();
    // The demo account is made when the first request waits for it.
    await get("/api/nothing");
    expect(backend.accountsLeft()).toBe(ACCOUNTS_PER_PAGE - 1);
    await post(REGISTER, { username: "ada", email: "ada@example.test", password: PASSWORD });
    expect(backend.accountsLeft()).toBe(ACCOUNTS_PER_PAGE - 2);
    backend.reset();
    await get("/api/nothing");
    expect(backend.accountsLeft()).toBe(ACCOUNTS_PER_PAGE - 1);
  });

  it("lets two registrations that arrive together take only the places left", async () => {
    const { clock, post } = setupBackend();
    for (let n = 2; n < ACCOUNTS_PER_PAGE; n += 1) {
      await post(REGISTER, {
        username: `u${String(n)}`,
        email: `u${String(n)}@example.test`,
        password: PASSWORD,
      });
      if (n % 5 === 0) clock.advance(60_000);
    }
    const both = await Promise.all(
      ["a", "b"].map((name) =>
        post(REGISTER, { username: name, email: `${name}@example.test`, password: PASSWORD }),
      ),
    );
    expect(both.map((reply) => reply.status).sort()).toEqual([200, 507]);
  });

  it("lets two registrations of one name that arrive together make only one account", async () => {
    const { post } = setupBackend();
    const body = { username: "twin", email: "twin@example.test", password: PASSWORD };
    const both = await Promise.all([post(REGISTER, body), post(REGISTER, body)]);
    expect(both.map((reply) => reply.status).sort()).toEqual([200, 400]);
    expect((await post(SIGN_IN, { identifier: "twin", password: PASSWORD })).status).toBe(200);
  });
});

describe("signing in", () => {
  it("takes the address in any case or the username, and answers with a cookie session's body", async () => {
    const { post, backend } = setupBackend();
    const first = await post(
      SIGN_IN,
      { identifier: "DEMO@Example.TEST", password: DEMO_ACCOUNT.password },
      { cookie: true },
    );
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      jwt: "access-token-1",
      user: wireUser(1, DEMO_ACCOUNT.username, DEMO_ACCOUNT.email),
      expiresIn: 600,
    });
    const second = await post(
      SIGN_IN,
      { identifier: DEMO_ACCOUNT.username, password: DEMO_ACCOUNT.password },
      { cookie: true },
    );
    expect(second.status).toBe(200);
    expect(backend.requests().map((entry) => entry.status)).toEqual([200, 200]);
  });

  it("puts the refresh token in the body unless the cookie was asked for", async () => {
    const { post } = setupBackend();
    const reply = await post(SIGN_IN, {
      identifier: DEMO_ACCOUNT.email,
      password: DEMO_ACCOUNT.password,
    });
    expect(reply.body).toMatchObject({ refreshToken: "session-1.refresh-secret-1" });
  });

  it("says the same for a wrong password, a password one character off and an account that is not there", async () => {
    const { post } = setupBackend();
    for (const [identifier, password] of [
      [DEMO_ACCOUNT.email, "wrong"],
      [DEMO_ACCOUNT.email, `${DEMO_ACCOUNT.password}x`],
      [DEMO_ACCOUNT.email, DEMO_ACCOUNT.password.slice(1)],
      ["nobody@example.test", DEMO_ACCOUNT.password],
      ["hasOwnProperty", DEMO_ACCOUNT.password],
    ] as const) {
      const reply = await post(SIGN_IN, { identifier, password });
      expect(reply, `${identifier} ${password}`).toMatchObject({ status: 400, body: BAD_LOGIN });
    }
  });

  it("refuses a missing or non-string field before it takes a turn", async () => {
    const { clock, post } = setupBackend();
    for (let n = 0; n < 10; n += 1) {
      expect((await post(SIGN_IN, { identifier: DEMO_ACCOUNT.email })).body).toEqual(
        fieldError(400, "password", "password is a required field"),
      );
      expect((await post(SIGN_IN, { identifier: 5, password: "x" })).body).toEqual(
        fieldError(
          400,
          "identifier",
          "identifier must be a `string` type, but the final value was: `5`.",
        ),
      );
    }
    clock.advance(0);
    const reply = await post(SIGN_IN, {
      identifier: DEMO_ACCOUNT.email,
      password: DEMO_ACCOUNT.password,
    });
    expect(reply.status).toBe(200);
  });

  it("refuses an identifier longer than any account's name before a turn or a lookup", async () => {
    const { post } = setupBackend();
    for (let n = 0; n < 10; n += 1) {
      const reply = await post(SIGN_IN, { identifier: "x".repeat(256), password: "x" });
      expect(reply).toMatchObject({ status: 400, body: BAD_LOGIN });
    }
    const ok = await post(SIGN_IN, {
      identifier: DEMO_ACCOUNT.email,
      password: DEMO_ACCOUNT.password,
    });
    expect(ok.status).toBe(200);
  });

  it("refuses the eleventh attempt at one account in a minute, whatever the earlier ones were, and says when to come back", async () => {
    const { clock, post } = setupBackend();
    const attempt = (password: string) =>
      post(SIGN_IN, { identifier: DEMO_ACCOUNT.email, password });
    for (let n = 0; n < 9; n += 1) expect((await attempt("wrong")).status).toBe(400);
    expect((await attempt(DEMO_ACCOUNT.password)).status).toBe(200);
    clock.advance(20_000);
    const refused = await attempt(DEMO_ACCOUNT.password);
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual(TOO_MANY);
    expect(refused.headers.get("Retry-After")).toBe("40");
    clock.advance(40_000);
    expect((await attempt(DEMO_ACCOUNT.password)).status).toBe(200);
  });

  it("counts an account by its folded name, so another spelling gets no turns of its own", async () => {
    const { post } = setupBackend();
    const spellings = ["demo", "DEMO", " demo ", "ｄｅｍｏ", "démo".normalize("NFD")];
    for (let n = 0; n < 10; n += 1) {
      const identifier = spellings[n % spellings.length] ?? "demo";
      await post(SIGN_IN, { identifier, password: "wrong" });
    }
    const eleventh = await post(SIGN_IN, { identifier: "Demo", password: "wrong" });
    expect(eleventh.status).toBe(429);
  });

  it("keeps each account's turns apart, under a ceiling of fifty for the address", async () => {
    const { post } = setupBackend();
    for (let n = 0; n < 50; n += 1) {
      const reply = await post(SIGN_IN, { identifier: `name${String(n)}`, password: "x" });
      expect(reply.status, String(n)).toBe(400);
    }
    const reply = await post(SIGN_IN, { identifier: "name50", password: "x" });
    expect(reply.status).toBe(429);
  });
});

describe("asking for a password reset", () => {
  it("answers alike for an account that is there and one that is not, and mails a code only to the first", async () => {
    const { backend, post } = setupBackend();
    const known = await post(FORGOT, { email: "Demo@example.test" });
    const unknown = await post(FORGOT, { email: "nobody@example.test" });
    expect(known).toMatchObject({ status: 200, body: { ok: true } });
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(backend.outbox()).toEqual([
      {
        id: 1,
        to: DEMO_ACCOUNT.email,
        kind: "password-reset",
        code: "CODE0001",
        sentAt: START,
        expiresAt: START + RESET_CODE_MINUTES * 60_000,
        used: false,
      },
    ]);
  });

  it("refuses an address that is not one or not a string", async () => {
    const { post } = setupBackend();
    expect((await post(FORGOT, { email: "nope" })).body).toEqual(
      fieldError(400, "email", "email must be a valid email"),
    );
    expect((await post(FORGOT, {})).body).toEqual(
      fieldError(400, "email", "email is a required field"),
    );
    expect((await post(FORGOT, { email: ["a@b.test"] })).status).toBe(400);
  });

  it("takes ten requests a minute for one address", async () => {
    const { clock, post } = setupBackend();
    for (let n = 0; n < 10; n += 1)
      expect((await post(FORGOT, { email: DEMO_ACCOUNT.email })).status).toBe(200);
    const refused = await post(FORGOT, { email: DEMO_ACCOUNT.email });
    expect(refused).toMatchObject({ status: 429, body: TOO_MANY });
    expect(refused.headers.get("Retry-After")).toBe("60");
    expect((await post(FORGOT, { email: "other@example.test" })).status).toBe(200);
    clock.advance(60_000);
    expect((await post(FORGOT, { email: DEMO_ACCOUNT.email })).status).toBe(200);
  });

  it("makes a newer code replace the older one, so only the last mailed works", async () => {
    const { backend, post } = setupBackend();
    await post(FORGOT, { email: DEMO_ACCOUNT.email });
    await post(FORGOT, { email: DEMO_ACCOUNT.email });
    expect(backend.outbox().map((mail) => mail.code)).toEqual(["CODE0001", "CODE0002"]);
    const body = { password: "a new password", passwordConfirmation: "a new password" };
    expect((await post(RESET, { ...body, code: "CODE0001" })).status).toBe(400);
    expect((await post(RESET, { ...body, code: "CODE0002" })).status).toBe(200);
  });
});

describe("resetting a password with the mailed code", () => {
  const mailed = async () => {
    const setup = setupBackend();
    await setup.post(FORGOT, { email: DEMO_ACCOUNT.email });
    return setup;
  };
  const body = (code: string) => ({
    code,
    password: "a new password",
    passwordConfirmation: "a new password",
  });

  it("sets the password, ends every session and signs in on a new one", async () => {
    const { get, post, signInDemo } = await mailed();
    const before = await signInDemo();
    const reply = await post(RESET, body("CODE0001"));
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      jwt: "access-token-2",
      user: wireUser(1, DEMO_ACCOUNT.username, DEMO_ACCOUNT.email),
      expiresIn: 600,
    });
    expect((await get("/api/users/me", { token: before.token })).status).toBe(401);
    expect(
      (await get("/api/users/me", { token: (reply.body as { jwt: string }).jwt })).status,
    ).toBe(200);
    const old = await post(SIGN_IN, {
      identifier: DEMO_ACCOUNT.email,
      password: DEMO_ACCOUNT.password,
    });
    expect(old.status).toBe(400);
    const fresh = await post(SIGN_IN, {
      identifier: DEMO_ACCOUNT.email,
      password: "a new password",
    });
    expect(fresh.status).toBe(200);
  });

  it("takes each code once", async () => {
    const { post } = await mailed();
    expect((await post(RESET, body("CODE0001"))).status).toBe(200);
    expect(await post(RESET, body("CODE0001"))).toMatchObject({
      status: 400,
      body: envelope(400, "ValidationError", "Incorrect code provided"),
    });
  });

  it("marks the mail of a code used once the password is set with it, and no other", async () => {
    const { backend, post } = await mailed();
    await post(FORGOT, { email: DEMO_ACCOUNT.email });
    expect((await post(RESET, body("CODE0002"))).status).toBe(200);
    expect(backend.outbox().map((mail) => [mail.code, mail.used])).toEqual([
      ["CODE0001", false],
      ["CODE0002", true],
    ]);
  });

  it("leaves the mail of a code unused when the code is refused for its password or its time", async () => {
    const { backend, clock, post } = await mailed();
    await post(RESET, { ...body("CODE0001"), passwordConfirmation: "other" });
    expect(backend.outbox().map((mail) => mail.used)).toEqual([false]);
    clock.advance(RESET_CODE_MINUTES * 60_000);
    await post(RESET, body("CODE0001"));
    expect(backend.outbox().map((mail) => mail.used)).toEqual([false]);
  });

  it("refuses a code that is wrong in the same words as one used or one that ran out", async () => {
    const { clock, post } = await mailed();
    const refused = envelope(400, "ValidationError", "Incorrect code provided");
    expect((await post(RESET, body("CODE0002"))).body).toEqual(refused);
    expect((await post(RESET, body("code0001"))).body, "the case counts").toEqual(refused);
    clock.advance(RESET_CODE_MINUTES * 60_000 - 1);
    expect((await post(RESET, body("CODE0001"))).status, "the last millisecond").toBe(200);
  });

  it("refuses a code the moment its time is up", async () => {
    const { clock, post } = await mailed();
    clock.advance(RESET_CODE_MINUTES * 60_000);
    expect(await post(RESET, body("CODE0001"))).toMatchObject({
      status: 400,
      body: envelope(400, "ValidationError", "Incorrect code provided"),
    });
  });

  it("does not use up a code on a refused password", async () => {
    const { post } = await mailed();
    const mismatched = await post(RESET, { ...body("CODE0001"), passwordConfirmation: "other" });
    expect(mismatched.body).toEqual(
      fieldError(400, "passwordConfirmation", "Passwords do not match"),
    );
    expect(
      (
        await post(RESET, {
          ...body("CODE0001"),
          password: "é".repeat(37),
          passwordConfirmation: "é".repeat(37),
        })
      ).body,
    ).toEqual(fieldError(400, "password", "Password must be less than 73 bytes"));
    expect((await post(RESET, body("CODE0001"))).status).toBe(200);
  });

  it("names what is missing, and refuses a code that is not text", async () => {
    const { post } = await mailed();
    expect((await post(RESET, {})).body).toEqual(
      envelope(400, "ValidationError", "3 errors occurred", {
        errors: [
          { path: ["password"], message: "password is a required field", name: "ValidationError" },
          {
            path: ["passwordConfirmation"],
            message: "passwordConfirmation is a required field",
            name: "ValidationError",
          },
          { path: ["code"], message: "code is a required field", name: "ValidationError" },
        ],
      }),
    );
    expect((await post(RESET, { ...body("x"), code: { $ne: "" } })).status).toBe(400);
    expect((await post(RESET, { ...body("x"), code: ["CODE0001"] })).status).toBe(400);
  });

  it("takes ten attempts a minute, wrong codes included", async () => {
    const { post } = await mailed();
    for (let n = 0; n < 10; n += 1) expect((await post(RESET, body("WRONG"))).status).toBe(400);
    expect((await post(RESET, body("CODE0001"))).status).toBe(429);
  });
});

describe("changing the password", () => {
  const change = {
    currentPassword: DEMO_ACCOUNT.password,
    password: "another password",
    passwordConfirmation: "another password",
  };

  it("needs a session", async () => {
    const { post } = setupBackend();
    expect(await post(CHANGE, change)).toMatchObject({
      status: 403,
      body: envelope(403, "ForbiddenError", "Forbidden"),
    });
    expect((await post(CHANGE, change, { token: "forged" })).status).toBe(401);
  });

  it("ends the account's other sessions and answers with a new one", async () => {
    const { get, post, signInDemo } = setupBackend();
    const other = await signInDemo();
    const here = await signInDemo();
    const reply = await post(CHANGE, change, { token: here.token });
    expect(reply.status).toBe(200);
    const fresh = (reply.body as { jwt: string }).jwt;
    expect((await get("/api/users/me", { token: other.token })).status).toBe(401);
    expect((await get("/api/users/me", { token: fresh })).status).toBe(200);
    expect(
      (await post(SIGN_IN, { identifier: DEMO_ACCOUNT.email, password: "another password" }))
        .status,
    ).toBe(200);
  });

  it("refuses a wrong current password, an unchanged one and a mismatch, each in its own words", async () => {
    const { post, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    expect((await post(CHANGE, { ...change, currentPassword: "wrong" }, { token })).body).toEqual(
      envelope(400, "ValidationError", "The provided current password is invalid"),
    );
    expect(
      (
        await post(
          CHANGE,
          {
            ...change,
            password: DEMO_ACCOUNT.password,
            passwordConfirmation: DEMO_ACCOUNT.password,
          },
          { token },
        )
      ).body,
    ).toEqual(
      envelope(
        400,
        "ValidationError",
        "Your new password must be different than your current password",
      ),
    );
    expect((await post(CHANGE, { ...change, passwordConfirmation: "x" }, { token })).body).toEqual(
      fieldError(400, "passwordConfirmation", "Passwords do not match"),
    );
  });

  it("takes ten attempts a minute", async () => {
    const { post, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    for (let n = 0; n < 10; n += 1) {
      expect((await post(CHANGE, { ...change, currentPassword: "wrong" }, { token })).status).toBe(
        400,
      );
    }
    expect((await post(CHANGE, change, { token })).status).toBe(429);
  });
});

describe("the account's own record", () => {
  it("is what /api/users/me answers for the session's account", async () => {
    const { get, register } = setupBackend();
    const { token } = await register("ada");
    expect(await get("/api/users/me", { token })).toMatchObject({
      status: 200,
      body: wireUser(2, "ada", "ada@example.test"),
    });
  });

  it("refuses a request without a token with 403 and one with a token it does not know with 401", async () => {
    const { get } = setupBackend();
    expect((await get("/api/users/me")).body).toEqual(envelope(403, "ForbiddenError", "Forbidden"));
    for (const authorization of [
      "Bearer forged",
      "Bearer ",
      "Basic abc",
      "bearer access-token-1",
      "Bearer access-token-1 x",
    ]) {
      const reply = await get("/api/users/me", { headers: { Authorization: authorization } });
      expect(reply, authorization).toMatchObject({
        status: 401,
        body: envelope(401, "UnauthorizedError", "Missing or invalid credentials"),
      });
    }
  });

  it("refuses a token once its ten minutes are over", async () => {
    const { clock, get, register } = setupBackend();
    const { token } = await register("ada");
    clock.advance(599_999);
    expect((await get("/api/users/me", { token })).status).toBe(200);
    clock.advance(1);
    expect((await get("/api/users/me", { token })).status).toBe(401);
  });
});

describe("the demo account", () => {
  it("is there from the start with the credentials the page shows", async () => {
    const { post } = setupBackend();
    expect(DEMO_ACCOUNT).toEqual({
      username: "demo",
      email: "demo@example.test",
      password: "demo-password-1",
    });
    const reply = await post(SIGN_IN, { identifier: "demo", password: "demo-password-1" });
    expect(reply.status).toBe(200);
  });

  it("keeps no password in any form that holds one: only a salted digest", async () => {
    const { backend, register } = setupBackend();
    await register("ada");
    const held = JSON.stringify(backend.requests()) + JSON.stringify(backend.outbox());
    expect(held).not.toContain(PASSWORD);
    expect(held).not.toContain(DEMO_ACCOUNT.password);
  });
});
