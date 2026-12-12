import { describe, expect, it } from "vitest";
import { MAX_BODY_CHARACTERS } from "./limits.ts";
import { MOCK_BACKEND_URL } from "./mock-backend.ts";
import { PASSWORD, envelope, setupBackend } from "./test-support.ts";

const REGISTER = "/api/auth/local/register";

describe("a request the mock cannot route", () => {
  it("answers an unknown path with Strapi's 404", async () => {
    const { get } = setupBackend();
    expect(await get("/api/nothing")).toMatchObject({
      status: 404,
      body: envelope(404, "NotFoundError", "Not Found"),
    });
  });

  it("answers a known path under another method as an unknown one, as the fake does", async () => {
    const { send } = setupBackend();
    for (const [method, path] of [
      ["GET", "/api/auth/local"],
      ["PUT", "/api/auth/local/register"],
      ["DELETE", "/api/users/me"],
      ["POST", "/api/auth/sessions"],
      ["PATCH", "/api/profiles"],
      ["TRACE", "/api/users/me"],
    ] as const) {
      expect((await send(method, path)).status, `${method} ${path}`).toBe(404);
    }
  });

  it("does not serve the email confirmation routes, which this backend has switched off", async () => {
    const { get, post } = setupBackend();
    expect((await get("/api/auth/email-confirmation?confirmation=x")).status).toBe(404);
    expect((await post("/api/auth/send-email-confirmation", { email: "a@b.test" })).status).toBe(
      404,
    );
  });

  it("answers a provider sign-in as a disabled provider, since the demo has none", async () => {
    const { get } = setupBackend();
    const expected = envelope(400, "ApplicationError", "This provider is disabled");
    expect((await get("/api/connect/github")).body).toEqual(expected);
    expect((await get("/api/auth/github/callback")).body).toEqual(expected);
  });

  it("refuses an address on another origin as a network failure, without answering or logging it", async () => {
    const { backend } = setupBackend();
    await expect(backend.fetch("https://example.com/api/users/me")).rejects.toThrow(TypeError);
    await expect(backend.fetch("http://identity.demo.invalid/api/users/me")).rejects.toThrow(
      TypeError,
    );
    await expect(backend.fetch(`${MOCK_BACKEND_URL}@evil.example/api/users/me`)).rejects.toThrow(
      TypeError,
    );
    expect(backend.requests()).toEqual([]);
  });

  it("refuses an address that is not one", async () => {
    const { backend } = setupBackend();
    await expect(backend.fetch("not an address")).rejects.toThrow(TypeError);
  });

  it("takes the request from a URL or a Request object as from a string", async () => {
    const { backend } = setupBackend();
    expect((await backend.fetch(new URL(`${MOCK_BACKEND_URL}/api/nothing`))).status).toBe(404);
    const request = new Request(`${MOCK_BACKEND_URL}${REGISTER}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "ada", email: "ada@example.test", password: PASSWORD }),
    });
    expect((await backend.fetch(request)).status).toBe(200);
  });

  it("is aborted as a network request is, answering nothing", async () => {
    const { backend, get } = setupBackend();
    const controller = new AbortController();
    controller.abort();
    await expect(get("/api/users/me", { signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(backend.requests()).toEqual([]);
  });

  it("is aborted while it waits for its answer", async () => {
    const { backend } = setupBackend();
    const controller = new AbortController();
    const pending = backend.fetch(`${MOCK_BACKEND_URL}/api/users/me`, {
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("a body the mock reads as its untrusted peer", () => {
  it("reads malformed JSON as an empty body, as the package's fake does, so the route names what is missing, and logs it", async () => {
    const { backend, send } = setupBackend();
    const reply = await send("POST", REGISTER, { raw: "{not json" });
    expect(reply.status).toBe(400);
    expect((reply.body as { error: { name: string } }).error.name).toBe("ValidationError");
    expect(backend.requests()).toEqual([
      { id: 1, method: "POST", route: "/api/auth/local/register", status: 400 },
    ]);
  });

  it("reads a body of a route that does not insist on JSON whatever its type, as the fake does", async () => {
    const { register, send } = setupBackend();
    const { token } = await register("ada");
    const reply = await send("POST", "/api/profiles", {
      raw: '{"data":{"displayName":"Ada"}}',
      contentType: "text/plain",
      token,
    });
    expect(reply.status).toBe(201);
  });

  it("refuses a body over the limit with a 413, whatever it holds", async () => {
    const { send } = setupBackend();
    const raw = JSON.stringify({ username: "x".repeat(MAX_BODY_CHARACTERS) });
    expect(raw.length).toBeGreaterThan(MAX_BODY_CHARACTERS);
    expect(await send("POST", REGISTER, { raw })).toMatchObject({
      status: 413,
      body: envelope(413, "PayloadTooLargeError", "The request body is too large"),
    });
  });

  it("takes a body of exactly the limit", async () => {
    const { send } = setupBackend();
    const filler = " ".repeat(MAX_BODY_CHARACTERS - 2);
    expect((await send("POST", REGISTER, { raw: `{}${filler}` })).status).toBe(400);
    expect(
      (await send("POST", REGISTER, { raw: `{}${filler} ` })).status,
      "one character over",
    ).toBe(413);
  });

  it("refuses a body that is not JSON on every write camis' StrapiJsonBody guards, a sign-out included", async () => {
    const { send, signInDemo } = setupBackend();
    const { token } = await signInDemo();
    for (const path of [
      "/api/auth/local",
      "/api/auth/forgot-password",
      "/api/auth/reset-password",
      "/api/auth/refresh",
      "/api/auth/change-password",
      "/api/auth/logout",
    ]) {
      const reply = await send("POST", path, { raw: "a=b", contentType: "text/plain", token });
      expect(reply.status, path).toBe(415);
    }
  });

  it("refuses a body that is not JSON by its type, as camis' StrapiJsonBody does", async () => {
    const { send } = setupBackend();
    for (const contentType of ["text/plain", "application/x-www-form-urlencoded", "", "json"]) {
      expect(
        await send("POST", REGISTER, { raw: "a=b", contentType }),
        `content type "${contentType}"`,
      ).toMatchObject({
        status: 415,
        body: envelope(
          415,
          "UnsupportedMediaTypeError",
          "The request body must be JSON (Content-Type: application/json)",
        ),
      });
    }
  });

  it("takes a +json type and a charset", async () => {
    const { send } = setupBackend();
    for (const contentType of ["application/vnd.api+json", "application/json; charset=utf-8"]) {
      const reply = await send("POST", REGISTER, { raw: "{}", contentType });
      expect(reply.status, contentType).toBe(400);
      expect((reply.body as { error: { name: string } }).error.name).toBe("ValidationError");
    }
  });

  it("reads a body that is not an object as one with no fields", async () => {
    const { send } = setupBackend();
    for (const raw of ["[]", "null", '"text"', "7", "true"]) {
      const reply = await send("POST", "/api/auth/local", { raw });
      expect(reply.status, raw).toBe(400);
      expect((reply.body as { error: { message: string } }).error.message, raw).toBe(
        "2 errors occurred",
      );
    }
  });

  it("answers a body nested past what the parser takes as malformed, never throwing", async () => {
    const { send } = setupBackend();
    const depth = MAX_BODY_CHARACTERS / 2 - 1;
    const raw = `${"[".repeat(depth)}${"]".repeat(depth)}`;
    const reply = await send("POST", REGISTER, { raw });
    expect([400, 413]).toContain(reply.status);
  });

  it("takes headers given as a Headers, a list or an object", async () => {
    const { backend } = setupBackend();
    const body = JSON.stringify({});
    const asked = (headers: HeadersInit) =>
      backend.fetch(`${MOCK_BACKEND_URL}${REGISTER}`, { method: "POST", headers, body });
    const json = { "Content-Type": "application/json" };
    expect((await asked(new Headers(json))).status).toBe(400);
    expect((await asked([["content-type", "application/json"]])).status).toBe(400);
    expect((await asked(json)).status).toBe(400);
  });

  it("never lets a body's own __proto__, constructor or prototype key reach Object.prototype", async () => {
    const { send } = setupBackend();
    const raw = `{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"username":"ada","email":"ada@example.test","password":"${PASSWORD}"}`;
    const reply = await send("POST", REGISTER, { raw });
    expect(reply).toMatchObject({
      status: 400,
      body: envelope(400, "ValidationError", "Invalid parameters: __proto__, constructor"),
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const profile = await send("POST", "/api/profiles", {
      raw: '{"data":{"displayName":"Ada","__proto__":{"polluted":"yes"}}}',
      token: await tokenOfNewAccount(send),
    });
    expect(profile).toMatchObject({
      status: 400,
      body: envelope(400, "ValidationError", "Invalid key __proto__"),
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses the names of Object.prototype's members as profile keys, which a plain lookup would take", async () => {
    const { send, register } = setupBackend();
    const { token } = await register("ada");
    for (const key of ["constructor", "toString", "hasOwnProperty", "valueOf"]) {
      expect(
        await send("POST", "/api/profiles", {
          body: { data: { displayName: "Ada", [key]: 1 } },
          token,
        }),
        key,
      ).toMatchObject({
        status: 400,
        body: envelope(400, "ValidationError", `Invalid key ${key}`),
      });
    }
  });

  it("treats an account named after an Object.prototype member as any other", async () => {
    const { post } = setupBackend();
    for (const name of ["constructor", "__proto__", "toString"]) {
      const reply = await post(REGISTER, {
        username: name,
        email: `${name.replace("_", "")}@example.test`,
        password: PASSWORD,
      });
      expect(reply.status, name).toBe(200);
      const signIn = await post("/api/auth/local", { identifier: name, password: PASSWORD });
      expect(signIn.status, name).toBe(200);
    }
    const unknown = await post("/api/auth/local", { identifier: "hasOwnProperty", password: "x" });
    expect(unknown).toMatchObject({
      status: 400,
      body: envelope(400, "ValidationError", "Invalid identifier or password"),
    });
  });
});

async function tokenOfNewAccount(send: ReturnType<typeof setupBackend>["send"]): Promise<string> {
  const reply = await send("POST", REGISTER, {
    body: { username: "eve", email: "eve@example.test", password: PASSWORD },
  });
  return (reply.body as { jwt: string }).jwt;
}
