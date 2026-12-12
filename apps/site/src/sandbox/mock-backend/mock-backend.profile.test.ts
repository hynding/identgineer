import { describe, expect, it } from "vitest";
import { START, envelope, fieldError, setupBackend } from "./test-support.ts";

const PROFILES = "/api/profiles";
const NONE = {
  data: [],
  meta: { pagination: { page: 1, pageSize: 25, pageCount: 1, total: 0 } },
};
const iso = (offsetMs = 0) => new Date(START + offsetMs).toISOString();

const profile = (documentId: string, values: Record<string, unknown>, updated = 0) => ({
  id: Number(documentId.slice("profile".length)),
  documentId,
  bio: null,
  language: "en",
  timezone: "UTC",
  marketingOptIn: false,
  ...values,
  createdAt: iso(),
  updatedAt: iso(updated),
  publishedAt: iso(),
});

describe("the owner's profile", () => {
  it("is empty until it is saved", async () => {
    const { get, register } = setupBackend();
    const { token } = await register("ada");
    expect((await get(PROFILES, { token })).body).toEqual(NONE);
  });

  it("is created with Strapi's defaults for what is left out", async () => {
    const { get, post, register } = setupBackend();
    const { token } = await register("ada");
    const created = await post(PROFILES, { data: { displayName: "Ada" } }, { token });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ data: profile("profile1", { displayName: "Ada" }), meta: {} });
    expect((await get(PROFILES, { token })).body).toEqual({
      data: [profile("profile1", { displayName: "Ada" })],
      meta: { pagination: { page: 1, pageSize: 25, pageCount: 1, total: 1 } },
    });
  });

  it("is updated in place, keeping what the update does not name, and dates the change", async () => {
    const { clock, send, post, register } = setupBackend();
    const { token } = await register("ada");
    await post(PROFILES, { data: { displayName: "Ada", bio: "Hello" } }, { token });
    clock.advance(5_000);
    const updated = await send("PUT", `${PROFILES}/profile1`, {
      body: { data: { displayName: "Ada L.", marketingOptIn: true } },
      token,
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({
      data: profile(
        "profile1",
        { displayName: "Ada L.", bio: "Hello", marketingOptIn: true },
        5_000,
      ),
      meta: {},
    });
  });

  it("takes one profile an account, whichever route makes it", async () => {
    const { post, register } = setupBackend();
    const { token } = await register("ada");
    await post(PROFILES, { data: { displayName: "Ada" } }, { token });
    expect((await post(PROFILES, { data: { displayName: "Again" } }, { token })).body).toEqual(
      fieldError(400, "owner", "This attribute must be unique"),
    );
  });

  it("is never read, changed or listed by another account", async () => {
    const { get, send, post, register } = setupBackend();
    const ada = await register("ada");
    const bob = await register("bob");
    await post(PROFILES, { data: { displayName: "Ada" } }, { token: ada.token });
    expect((await get(PROFILES, { token: bob.token })).body).toEqual(NONE);
    const attack = await send("PUT", `${PROFILES}/profile1`, {
      body: { data: { displayName: "Mallory" } },
      token: bob.token,
    });
    expect(attack).toMatchObject({
      status: 404,
      body: envelope(404, "NotFoundError", "Not Found"),
    });
    const own = await get(PROFILES, { token: ada.token });
    expect((own.body as { data: { displayName: string }[] }).data[0]?.displayName).toBe("Ada");
  });

  it("answers an id that is not there, is malformed or is a prototype member with 404", async () => {
    const { send, register } = setupBackend();
    const { token } = await register("ada");
    for (const id of [
      "profile9",
      "",
      "%",
      "%E0%A4%A",
      "__proto__",
      "constructor",
      "x".repeat(4_000),
    ]) {
      const reply = await send("PUT", `${PROFILES}/${id}`, {
        body: { data: { displayName: "x" } },
        token,
      });
      expect(reply.status, id.slice(0, 20)).toBe(404);
    }
  });

  it("needs a session on every route", async () => {
    const { send } = setupBackend();
    for (const [method, path] of [
      ["GET", PROFILES],
      ["POST", PROFILES],
      ["PUT", `${PROFILES}/profile1`],
    ] as const) {
      expect((await send(method, path, { body: { data: {} } })).status, method).toBe(403);
      expect(
        (await send(method, path, { body: { data: {} }, token: "forged" })).status,
        method,
      ).toBe(401);
    }
  });
});

describe("what a profile may hold", () => {
  const create = async (data: unknown) => {
    const { post, register } = setupBackend();
    const { token } = await register("ada");
    return post(PROFILES, { data }, { token });
  };

  it("needs the data, as a plain object", async () => {
    const missing = envelope(400, "ValidationError", 'Missing "data" payload in the request body');
    const { post, register } = setupBackend();
    const { token } = await register("ada");
    for (const body of [{}, { data: null }, { data: [] }, { data: "x" }, { displayName: "Ada" }]) {
      expect((await post(PROFILES, body, { token })).body, JSON.stringify(body)).toEqual(missing);
    }
  });

  it("needs a display name on creation, and never an empty or null one", async () => {
    const required = fieldError(400, "displayName", "displayName is a required field");
    expect((await create({})).body).toEqual(required);
    expect((await create({ displayName: "" })).body).toEqual(required);
    expect((await create({ displayName: null })).body).toEqual(required);
  });

  it("bounds each text by characters, not UTF-16 units", async () => {
    expect((await create({ displayName: "x".repeat(81) })).body).toEqual(
      fieldError(400, "displayName", "must be at most 80 characters"),
    );
    expect((await create({ displayName: "😀".repeat(80) })).status).toBe(201);
    expect((await create({ displayName: "Ada", bio: "x".repeat(501) })).body).toEqual(
      fieldError(400, "bio", "must be at most 500 characters"),
    );
    expect((await create({ displayName: "Ada", bio: "😀".repeat(500) })).status).toBe(201);
  });

  it("checks the language and the time zone by their patterns", async () => {
    const pattern = (field: string) => fieldError(400, field, "must match the pattern");
    expect((await create({ displayName: "Ada", language: "english" })).body).toEqual(
      pattern("language"),
    );
    expect((await create({ displayName: "Ada", language: "en-GB" })).status).toBe(201);
    expect((await create({ displayName: "Ada", timezone: "Mars/Olympus Mons" })).body).toEqual(
      pattern("timezone"),
    );
    expect((await create({ displayName: "Ada", timezone: "Europe/Berlin" })).status).toBe(201);
  });

  it("takes a flag only as a boolean and a text only as text, and null where a field may be empty", async () => {
    expect((await create({ displayName: "Ada", marketingOptIn: "yes" })).body).toEqual(
      fieldError(400, "marketingOptIn", "must be a boolean"),
    );
    expect((await create({ displayName: "Ada", bio: 5 })).body).toEqual(
      fieldError(400, "bio", "must be a string"),
    );
    expect((await create({ displayName: "Ada", bio: null })).status).toBe(201);
  });

  it("names every field that fails, in the order of the content type", async () => {
    const reply = await create({ displayName: "x".repeat(81), bio: 1, marketingOptIn: 1 });
    expect(reply.body).toEqual(
      envelope(400, "ValidationError", "3 errors occurred", {
        errors: [
          {
            path: ["displayName"],
            message: "must be at most 80 characters",
            name: "ValidationError",
          },
          { path: ["bio"], message: "must be a string", name: "ValidationError" },
          { path: ["marketingOptIn"], message: "must be a boolean", name: "ValidationError" },
        ],
      }),
    );
  });

  it("refuses a key the content type does not have, naming the first", async () => {
    expect((await create({ displayName: "Ada", owner: 1, publishedAt: null })).body).toEqual(
      envelope(400, "ValidationError", "Invalid key owner"),
    );
  });
});
