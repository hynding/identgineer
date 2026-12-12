import { describe, expect, it } from "vitest";
import { SESSIONS_PER_ACCOUNT } from "./limits.ts";
import { DEMO_ACCOUNT, MOCK_BACKEND_URL } from "./mock-backend.ts";
import { START, envelope, setupBackend } from "./test-support.ts";

const REFRESH = "/api/auth/refresh";
const LOGOUT = "/api/auth/logout";
const SESSIONS = "/api/auth/sessions";
const UNAUTHORIZED = envelope(401, "UnauthorizedError", "Missing or invalid credentials");
const iso = (offsetMs = 0) => new Date(START + offsetMs).toISOString();

describe("refreshing a session", () => {
  it("rotates the refresh token held in the cookie and answers with a new access token alone", async () => {
    const { post, signInDemo } = setupBackend();
    await signInDemo();
    const reply = await post(REFRESH, undefined, { cookie: true });
    expect(reply).toMatchObject({
      status: 200,
      body: { jwt: "access-token-2", expiresIn: 600 },
    });
    expect(Object.keys(reply.body as object).sort()).toEqual(["expiresIn", "jwt"]);
    expect((await post(REFRESH, undefined, { cookie: true })).status, "the new cookie").toBe(200);
  });

  it("keeps the earlier access token valid until its own time is up", async () => {
    const { get, post, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    await post(REFRESH, undefined, { cookie: true });
    expect((await get("/api/users/me", { token })).status).toBe(200);
  });

  it("takes the refresh token from the body when no cookie is sent, and answers with one in the body", async () => {
    const { post, register } = setupBackend();
    const { refreshToken } = await register("ada");
    const reply = await post(REFRESH, { refreshToken });
    expect(reply.body).toEqual({
      jwt: "access-token-2",
      refreshToken: "session-2.refresh-secret-2",
      expiresIn: 600,
    });
  });

  it("refuses a refresh token that was rotated, with no second chance", async () => {
    const { post, register } = setupBackend();
    const { refreshToken } = await register("ada");
    expect((await post(REFRESH, { refreshToken })).status).toBe(200);
    expect(await post(REFRESH, { refreshToken })).toMatchObject({
      status: 401,
      body: envelope(401, "UnauthorizedError", "Invalid refresh token"),
    });
  });

  it("refuses a request that carries no refresh token", async () => {
    const { post } = setupBackend();
    expect(await post(REFRESH, {})).toMatchObject({
      status: 400,
      body: envelope(400, "BadRequestError", "Missing refresh token"),
    });
    expect((await post(REFRESH, { refreshToken: "" })).status).toBe(400);
    expect((await post(REFRESH, undefined, { cookie: true })).status, "an empty jar").toBe(400);
  });

  it("keeps the refresh cookie only from a request that included its credentials, as a browser does", async () => {
    const { post } = setupBackend();
    await post(
      "/api/auth/local",
      { identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password },
      { cookie: true, credentials: "omit" },
    );
    expect((await post(REFRESH, undefined, { cookie: true })).status, "an empty jar").toBe(400);
  });

  it("does not send the cookie the request did not ask to carry", async () => {
    const { post, signInDemo } = setupBackend();
    await signInDemo();
    expect((await post(REFRESH, {}, { credentials: "omit" })).status).toBe(400);
  });

  it("refuses refresh tokens that are forged, malformed, from another account's session or not text, without failing", async () => {
    const { post, register } = setupBackend();
    const { refreshToken } = await register("ada");
    const secretless = refreshToken.split(".")[0] ?? "";
    for (const forged of [
      `${secretless}.wrong`,
      secretless,
      "nobody.secret",
      ".",
      "..",
      "__proto__.__proto__",
      "constructor.constructor",
      "x".repeat(10_000),
      "a.b.c.d",
      `${secretless}.refresh-secret-1.extra`,
    ]) {
      const reply = await post(REFRESH, { refreshToken: forged });
      expect(reply.status, forged.slice(0, 40)).toBe(401);
    }
    for (const notText of [1, true, ["a.b"], { a: 1 }]) {
      const reply = await post(REFRESH, { refreshToken: notText });
      expect(reply.status, JSON.stringify(notText)).toBe(400);
    }
    expect((await post(REFRESH, { refreshToken })).status, "the true one still works").toBe(200);
  });

  it("refuses the cookie on a request only another site's page could send, as camis' refuseForeignCookie does", async () => {
    const { post, signInDemo } = setupBackend();
    await signInDemo();
    const foreign = await post(REFRESH, undefined, { credentials: "include" });
    expect(foreign).toMatchObject({
      status: 403,
      body: envelope(403, "ForbiddenError", "The refresh cookie is not accepted from this origin"),
    });
    const elsewhere = await post(REFRESH, undefined, {
      credentials: "include",
      headers: { Origin: "https://evil.example" },
    });
    expect(elsewhere.status).toBe(403);
    const own = await post(REFRESH, undefined, {
      credentials: "include",
      headers: { Origin: MOCK_BACKEND_URL },
    });
    expect(own.status).toBe(200);
  });

  it("refuses a session that is carried: it is a guest route", async () => {
    const { post, register } = setupBackend();
    const { token, refreshToken } = await register("ada");
    expect((await post(REFRESH, { refreshToken }, { token })).status).toBe(403);
    expect((await post(REFRESH, { refreshToken }, { token: "forged" })).status).toBe(401);
  });

  it("counts only the refreshes that fail, sixty a minute, and never refuses a good one for them", async () => {
    const { clock, post, register } = setupBackend();
    const { refreshToken } = await register("ada");
    for (let n = 0; n < 60; n += 1) {
      expect((await post(REFRESH, { refreshToken: "bad.token" })).status).toBe(401);
    }
    const refused = await post(REFRESH, { refreshToken: "bad.token" });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("60");
    expect((await post(REFRESH, { refreshToken })).status).toBe(200);
    clock.advance(60_000);
    expect((await post(REFRESH, { refreshToken: "bad.token" })).status).toBe(401);
  });

  it("opens a successor session with a new id at the refresh and keeps its sign-in time", async () => {
    const { clock, get, post, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    clock.advance(120_000);
    const refreshed = await post(REFRESH, undefined, { cookie: true });
    const fresh = (refreshed.body as { jwt: string }).jwt;
    const list = await get(SESSIONS, { token: fresh });
    expect(list.body).toEqual({
      data: [
        {
          id: "session-2",
          deviceName: "This browser",
          current: true,
          loginAt: iso(),
          lastActiveAt: iso(120_000),
        },
      ],
    });
    expect(token).not.toBe(fresh);
  });

  it("ends nothing when the id from before a refresh is revoked, as the real API does: the answer is 200 and the device stays signed in", async () => {
    const { get, send, signInDemo, post } = setupBackend();
    const { token } = await signInDemo();
    const before = ((await get(SESSIONS, { token })).body as { data: { id: string }[] }).data[0];
    const refreshed = (await post(REFRESH, undefined, { cookie: true })).body as { jwt: string };
    const reply = await send("DELETE", `${SESSIONS}/${before?.id ?? ""}`, { token: refreshed.jwt });
    expect(reply.status).toBe(200);
    expect((await get("/api/users/me", { token: refreshed.jwt })).status).toBe(200);
    expect(
      ((await get(SESSIONS, { token: refreshed.jwt })).body as { data: unknown[] }).data,
    ).toHaveLength(1);
  });

  it("acts for the successor with an access token issued before the refresh", async () => {
    const { get, post, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    await post(REFRESH, undefined, { cookie: true });
    const list = (await get(SESSIONS, { token })).body as {
      data: { id: string; current: boolean }[];
    };
    expect(list.data).toEqual([expect.objectContaining({ id: "session-2", current: true })]);
  });
});

describe("the session list", () => {
  it("is the account's own, this one first and marked current, then the latest used first", async () => {
    const { clock, backend, get, signInDemo } = setupBackend();
    const first = await signInDemo();
    clock.advance(1_000);
    await signInDemo();
    clock.advance(1_000);
    const third = await signInDemo();
    expect(backend.addDevice(1)).toBe(true);
    const list = await get(SESSIONS, { token: first.token });
    expect(
      (list.body as { data: { id: string; current: boolean }[] }).data.map((s) => [
        s.id,
        s.current,
      ]),
    ).toEqual([
      ["session-1", true],
      ["session-3", false],
      ["session-4", false],
      ["session-2", false],
    ]);
    const own = await get(SESSIONS, { token: third.token });
    expect(own.status).toBe(200);
  });

  it("holds nothing of another account", async () => {
    const { get, register, signInDemo } = setupBackend();
    await signInDemo();
    const { token } = await register("ada");
    const list = await get(SESSIONS, { token });
    expect((list.body as { data: unknown[] }).data).toHaveLength(1);
  });

  it("needs a session", async () => {
    const { get } = setupBackend();
    expect((await get(SESSIONS)).status).toBe(403);
    expect((await get(SESSIONS, { token: "forged" })).body).toEqual(UNAUTHORIZED);
  });
});

describe("ending a session by its id", () => {
  it("ends another of the account's sessions, whose tokens then stop working", async () => {
    const { send, get, post, register, backend } = setupBackend();
    const here = await register("ada");
    const other = await post("/api/auth/local", {
      identifier: "ada",
      password: "correct horse battery staple",
    });
    const otherBody = other.body as { jwt: string; refreshToken: string };
    expect(backend.requests()).toHaveLength(2);
    const reply = await send("DELETE", `${SESSIONS}/session-2`, { token: here.token });
    expect(reply).toMatchObject({ status: 200, body: { data: {} } });
    expect((await get("/api/users/me", { token: otherBody.jwt })).status).toBe(401);
    expect((await post(REFRESH, { refreshToken: otherBody.refreshToken })).status).toBe(401);
    expect((await get("/api/users/me", { token: here.token })).status).toBe(200);
  });

  it("answers an id that is not there, is another account's or is malformed with the same 404, and ends nothing", async () => {
    const { send, get, register, signInDemo } = setupBackend();
    const demo = await signInDemo();
    const ada = await register("ada");
    const ids = [
      "session-1",
      "nope",
      "",
      "%",
      "%E0%A4%A",
      "..%2F..%2Fusers%2Fme",
      "__proto__",
      "constructor",
      "x".repeat(5_000),
    ];
    for (const id of ids) {
      const reply = await send("DELETE", `${SESSIONS}/${id}`, { token: ada.token });
      expect(reply.status, id.slice(0, 30)).toBe(404);
    }
    expect((await send("DELETE", `${SESSIONS}/session-1`, { token: ada.token })).body).toEqual(
      envelope(404, "NotFoundError", "Session not found"),
    );
    expect(
      (await get("/api/users/me", { token: demo.token })).status,
      "the demo's session lives",
    ).toBe(200);
    const list = await get(SESSIONS, { token: demo.token });
    expect((list.body as { data: unknown[] }).data).toHaveLength(1);
  });

  it("ends the caller's own session when asked, as the fake does", async () => {
    const { send, get, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    expect((await send("DELETE", `${SESSIONS}/session-1`, { token })).status).toBe(200);
    expect((await get("/api/users/me", { token })).status).toBe(401);
  });

  it("needs a session", async () => {
    const { send } = setupBackend();
    expect((await send("DELETE", `${SESSIONS}/session-1`)).status).toBe(403);
  });
});

describe("logging out", () => {
  it("ends this session alone and clears its cookie", async () => {
    const { get, post, signInDemo } = setupBackend();
    const one = await signInDemo();
    const two = await signInDemo();
    const reply = await post(LOGOUT, {}, { token: two.token, cookie: true });
    expect(reply).toMatchObject({ status: 200, body: { ok: true } });
    expect((await get("/api/users/me", { token: two.token })).status).toBe(401);
    expect((await get("/api/users/me", { token: one.token })).status).toBe(200);
    expect((await post(REFRESH, undefined, { cookie: true })).status, "the cookie is gone").toBe(
      400,
    );
  });

  it("keeps a cookie that names another session, which another tab owns", async () => {
    const { get, post, signInDemo, register } = setupBackend();
    const { token } = await signInDemo();
    const { token: other } = await register("ada");
    // The jar holds the demo's session; the bearer token is ada's own.
    expect((await post(LOGOUT, {}, { token: other, cookie: true })).status).toBe(200);
    expect((await post(REFRESH, undefined, { cookie: true })).status).toBe(200);
    expect((await get("/api/users/me", { token })).status).toBe(200);
  });

  it("ends every session of the account for scope all", async () => {
    const { get, post, signInDemo } = setupBackend();
    const one = await signInDemo();
    const two = await signInDemo();
    expect((await post(LOGOUT, { scope: "all" }, { token: two.token, cookie: true })).status).toBe(
      200,
    );
    expect((await get("/api/users/me", { token: one.token })).status).toBe(401);
    expect((await get("/api/users/me", { token: two.token })).status).toBe(401);
  });

  it("does not end another account's sessions for scope all", async () => {
    const { get, post, signInDemo, register } = setupBackend();
    const demo = await signInDemo();
    const ada = await register("ada");
    await post(LOGOUT, { scope: "all" }, { token: ada.token });
    expect((await get("/api/users/me", { token: demo.token })).status).toBe(200);
  });

  it("needs a session", async () => {
    const { post } = setupBackend();
    expect((await post(LOGOUT, {})).status).toBe(403);
    expect((await post(LOGOUT, {}, { token: "forged" })).status).toBe(401);
  });
});

describe("a session of another device", () => {
  it("is told of by the backend only while a device the page added is signed in for the account", async () => {
    const { backend, get, post, send, signInDemo, register } = setupBackend();
    const { token } = await signInDemo();
    expect(backend.hasAddedDevice(1)).toBe(false);
    backend.addDevice(1);
    expect(backend.hasAddedDevice(1)).toBe(true);
    const other = await register("bob");
    expect(backend.hasAddedDevice(2), "another account's").toBe(false);
    expect(other.token).toBeDefined();
    const list = (await get(SESSIONS, { token })).body as {
      data: { id: string; current: boolean }[];
    };
    const device = list.data.find((session) => !session.current);
    await send("DELETE", `${SESSIONS}/${device?.id ?? ""}`, { token });
    expect(backend.hasAddedDevice(1), "after its session was ended").toBe(false);
    backend.addDevice(1);
    await post("/api/auth/logout", { scope: "all" }, { token });
    expect(backend.hasAddedDevice(1), "after every session was ended").toBe(false);
  });

  it("is refused for an account that holds the most sessions, and the visitor's own is never dropped for it", async () => {
    const { backend, get, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    for (let n = 1; n < SESSIONS_PER_ACCOUNT; n += 1)
      expect(backend.addDevice(1), String(n)).toBe(true);
    expect(backend.canAddDevice(1)).toBe(false);
    expect(backend.addDevice(1)).toBe(false);
    const list = (await get(SESSIONS, { token })).body as { data: { current: boolean }[] };
    expect(list.data).toHaveLength(SESSIONS_PER_ACCOUNT);
    expect(list.data.some((session) => session.current)).toBe(true);
    expect((await get("/api/users/me", { token })).status).toBe(200);
  });

  it("drops the oldest session but never the one a sign-in opens, when the form signs in at the limit", async () => {
    const { clock, backend, get, signInDemo } = setupBackend();
    const first = await signInDemo();
    for (let n = 1; n < SESSIONS_PER_ACCOUNT; n += 1) {
      clock.advance(1_000);
      expect(backend.addDevice(1)).toBe(true);
    }
    clock.advance(1_000);
    const again = await signInDemo();
    expect((await get("/api/users/me", { token: again.token })).status).toBe(200);
    expect((await get("/api/users/me", { token: first.token })).status).toBe(401);
    const list = (await get(SESSIONS, { token: again.token })).body as { data: unknown[] };
    expect(list.data).toHaveLength(SESSIONS_PER_ACCOUNT);
  });

  it("is opened for an account by the page, listed under its device's name and not current", async () => {
    const { backend, get, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    expect(backend.addDevice(1)).toBe(true);
    expect(backend.addDevice(1)).toBe(true);
    expect(backend.addDevice(1)).toBe(true);
    expect(backend.addDevice(1)).toBe(true);
    const list = await get(SESSIONS, { token });
    const names = (list.body as { data: { deviceName: string; current: boolean }[] }).data
      .filter((session) => !session.current)
      .map((session) => session.deviceName);
    expect(names).toEqual([
      "Safari on iPhone",
      "Edge on Windows",
      "Firefox on Linux",
      "Safari on iPhone",
    ]);
  });

  it("is refused for an account that does not exist", () => {
    const { backend } = setupBackend();
    expect(backend.addDevice(99)).toBe(false);
    expect(backend.addDevice(Number.NaN)).toBe(false);
  });
});
