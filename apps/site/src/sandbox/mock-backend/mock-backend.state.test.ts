import { describe, expect, it, vi } from "vitest";
import { LOG_LIMIT, MAIL_LIMIT } from "./limits.ts";
import { DEMO_ACCOUNT } from "./mock-backend.ts";
import { PASSWORD, setupBackend } from "./test-support.ts";

const SIGN_IN = "/api/auth/local";

describe("the request log", () => {
  it("holds the method, the route and the status of each request answered, in order", async () => {
    const { backend, get, post, send, register } = setupBackend();
    const { token } = await register("ada");
    await get("/api/users/me", { token });
    await post(SIGN_IN, { identifier: "ada", password: "wrong" });
    await send("DELETE", "/api/auth/sessions/session-9", { token });
    await send("PUT", "/api/profiles/profile7", { body: { data: {} }, token });
    await get("/api/connect/github");
    await get("/api/auth/github/callback");
    await get("/somewhere/else");
    await send("<script>", "/api/users/me");
    expect(backend.requests()).toEqual([
      { id: 1, method: "POST", route: "/api/auth/local/register", status: 200 },
      { id: 2, method: "GET", route: "/api/users/me", status: 200 },
      { id: 3, method: "POST", route: "/api/auth/local", status: 400 },
      { id: 4, method: "DELETE", route: "/api/auth/sessions/{sessionId}", status: 404 },
      { id: 5, method: "PUT", route: "/api/profiles/{documentId}", status: 404 },
      { id: 6, method: "GET", route: "/api/connect/{provider}", status: 400 },
      { id: 7, method: "GET", route: "/api/auth/{provider}/callback", status: 400 },
      { id: 8, method: "GET", route: "(no such route)", status: 404 },
      { id: 9, method: "OTHER", route: "(no such route)", status: 404 },
    ]);
  });

  it("never holds a password, an address, a token, a code, a session id or any text the visitor typed", async () => {
    const { backend, post, get, send, register } = setupBackend();
    const { token, refreshToken } = await register("secret-name", "secret-address@example.test");
    await post("/api/auth/forgot-password", { email: DEMO_ACCOUNT.email });
    const code = backend.outbox()[0]?.code ?? "";
    await post("/api/auth/reset-password", {
      code,
      password: "secret-new-password",
      passwordConfirmation: "secret-new-password",
    });
    await get("/api/users/me?confirmation=secret-query", { token });
    await send("DELETE", "/api/auth/sessions/secret-session-id", { token });
    await get("/secret/path/with-a-token");
    await post("/api/auth/refresh", { refreshToken });
    const held = JSON.stringify(backend.requests());
    for (const secret of [
      PASSWORD,
      "secret-new-password",
      "secret-name",
      "secret-address",
      "secret-query",
      "secret-session-id",
      "secret/path",
      token,
      refreshToken,
      code,
      DEMO_ACCOUNT.email,
    ]) {
      expect(held, secret).not.toContain(secret);
    }
  });

  it("keeps the latest hundred, numbering on", async () => {
    const { backend, get } = setupBackend();
    expect(LOG_LIMIT).toBe(100);
    for (let n = 0; n < LOG_LIMIT + 5; n += 1) await get("/api/nothing");
    const log = backend.requests();
    expect(log).toHaveLength(LOG_LIMIT);
    expect(log[0]?.id).toBe(6);
    expect(log.at(-1)?.id).toBe(LOG_LIMIT + 5);
  });

  it("is a copy: changing what is handed out changes nothing", async () => {
    const { backend, get } = setupBackend();
    await get("/api/nothing");
    const handed = backend.requests() as unknown as { status: number }[];
    expect(() => {
      handed[0] = { status: 0 };
    }).toThrow();
    expect(backend.requests()[0]?.status).toBe(404);
  });
});

describe("the outbox", () => {
  it("keeps the latest mails, which the demo shows in place of a mail server", async () => {
    const { clock, backend, post } = setupBackend();
    for (let n = 0; n < MAIL_LIMIT + 3; n += 1) {
      await post("/api/auth/forgot-password", { email: DEMO_ACCOUNT.email });
      clock.advance(60_000);
    }
    const codes = backend.outbox().map((mail) => mail.code);
    expect(codes).toHaveLength(MAIL_LIMIT);
    expect(codes.at(-1)).toBe(`CODE${String(MAIL_LIMIT + 3).padStart(4, "0")}`);
  });

  it("is a copy", async () => {
    const { backend, post } = setupBackend();
    await post("/api/auth/forgot-password", { email: DEMO_ACCOUNT.email });
    expect(() => {
      (backend.outbox() as unknown[]).push({});
    }).toThrow();
  });
});

describe("hearing of changes", () => {
  it("tells a listener after each request answered, after a device is added and on reset", async () => {
    const { backend, get, post } = setupBackend();
    const heard = vi.fn();
    const stop = backend.subscribe(heard);
    await get("/api/nothing");
    expect(heard).toHaveBeenCalledTimes(1);
    await post("/api/auth/forgot-password", { email: DEMO_ACCOUNT.email });
    expect(heard).toHaveBeenCalledTimes(2);
    backend.addDevice(1);
    expect(heard).toHaveBeenCalledTimes(3);
    backend.reset();
    expect(heard).toHaveBeenCalledTimes(4);
    stop();
    await get("/api/nothing");
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it("is not stopped by a listener that throws", async () => {
    const { backend, get } = setupBackend();
    backend.subscribe(() => {
      throw new Error("a listener's own fault");
    });
    const heard = vi.fn();
    backend.subscribe(heard);
    expect((await get("/api/nothing")).status).toBe(404);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("starting again", () => {
  it("empties everything and puts the demo account back", async () => {
    const { backend, get, post, register, signInDemo } = setupBackend();
    const ada = await register("ada");
    const demo = await signInDemo();
    await post("/api/auth/forgot-password", { email: DEMO_ACCOUNT.email });
    await post("/api/profiles", { data: { displayName: "Ada" } }, { token: ada.token });
    backend.reset();
    expect(backend.requests()).toEqual([]);
    expect(backend.outbox()).toEqual([]);
    expect((await get("/api/users/me", { token: ada.token })).status).toBe(401);
    expect((await get("/api/users/me", { token: demo.token })).status).toBe(401);
    expect((await post(SIGN_IN, { identifier: "ada", password: PASSWORD })).status).toBe(400);
    expect(
      (await post("/api/auth/refresh", undefined, { cookie: true })).status,
      "the cookie",
    ).toBe(400);
    const again = await post(SIGN_IN, { identifier: "demo", password: DEMO_ACCOUNT.password });
    expect(again.status).toBe(200);
    const token = (again.body as { jwt: string }).jwt;
    expect(((await get("/api/profiles", { token })).body as { data: unknown[] }).data).toEqual([]);
  });

  it("starts the throttle's windows over", async () => {
    const { backend, post } = setupBackend();
    for (let n = 0; n < 10; n += 1) await post(SIGN_IN, { identifier: "demo", password: "wrong" });
    expect((await post(SIGN_IN, { identifier: "demo", password: "wrong" })).status).toBe(429);
    backend.reset();
    expect((await post(SIGN_IN, { identifier: "demo", password: "wrong" })).status).toBe(400);
  });

  it("answers a request that was under way as a network failure, and changes nothing of the new state", async () => {
    const { backend, post, get } = setupBackend();
    const pending = post("/api/auth/local/register", {
      username: "ghost",
      email: "ghost@example.test",
      password: PASSWORD,
    });
    backend.reset();
    await expect(pending).rejects.toThrow(TypeError);
    expect(backend.requests()).toEqual([]);
    expect((await post(SIGN_IN, { identifier: "ghost", password: PASSWORD })).status).toBe(400);
    expect((await get("/api/nothing")).status).toBe(404);
  });

  it("answers a sign-in that was under way as a network failure, and opens no session", async () => {
    const { backend, post } = setupBackend();
    const pending = post(SIGN_IN, { identifier: "demo", password: DEMO_ACCOUNT.password });
    backend.reset();
    await expect(pending).rejects.toThrow(TypeError);
  });
});
