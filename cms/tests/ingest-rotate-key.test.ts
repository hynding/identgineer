import { describe, expect, it } from "vitest";
import controller, {
  type RotationContext,
  type RotationStrapiLike,
} from "../protected/src/api/property/controllers/rotate-ingest-key.ts";

// The Strapi handler of POST /api/properties/:id/ingest-key through its controller, against a
// stand-in for Strapi's document service: the owner's property gets a new key the server chose.

const ME = 7;
const SOMEONE_ELSE = 8;
const MINE = "ownedbyme000000000000001";
const THEIRS = "ownedbythem0000000000002";
const MISSING = "nosuchproperty0000000003";
const STRONG_KEY = /^pk_[A-Za-z0-9]{40}$/;
const CHOSEN = `pk_${"A".repeat(40)}`;

interface PropertyRow {
  readonly documentId: string;
  readonly ownerId: number;
  ingestKey: string;
}

interface Filters {
  readonly documentId: { $eq: unknown };
  readonly owner: { id: { $eq: unknown } };
}

const fakeStrapi = (fail?: "lookup" | "update" | "vanish") => {
  const rows: PropertyRow[] = [
    { documentId: MINE, ownerId: ME, ingestKey: `pk_${"m".repeat(40)}` },
    { documentId: THEIRS, ownerId: SOMEONE_ELSE, ingestKey: `pk_${"t".repeat(40)}` },
  ];
  const logged: string[] = [];
  const updates: Record<string, unknown>[] = [];
  const strapi: RotationStrapiLike = {
    documents(uid) {
      expect(uid).toBe("api::property.property");
      return {
        findFirst(params) {
          if (fail === "lookup") {
            return Promise.reject(new Error(`SQLITE_ERROR: select where document_id = '${MINE}'`));
          }
          const filters = params.filters as Filters;
          const row = rows.find(
            (property) =>
              property.documentId === filters.documentId.$eq &&
              property.ownerId === filters.owner.id.$eq,
          );
          return Promise.resolve(row === undefined ? null : { documentId: row.documentId });
        },
        update(params) {
          updates.push(params);
          const data = params.data as { ingestKey: string };
          if (fail === "update") {
            return Promise.reject(new TypeError(`SQLITE_ERROR: update set ${data.ingestKey}`));
          }
          if (fail === "vanish") {
            // Deleted between the lookup and the update: Strapi updates nothing and gives back null.
            rows.splice(
              rows.findIndex((property) => property.documentId === params.documentId),
              1,
            );
          }
          const row = rows.find((property) => property.documentId === params.documentId);
          if (row === undefined) return Promise.resolve(null);
          row.ingestKey = data.ingestKey;
          return Promise.resolve({ documentId: params.documentId });
        },
      };
    },
    log: { error: (message) => logged.push(message) },
  };
  return { strapi, rows, logged, updates };
};

const rotate = async (
  strapi: RotationStrapiLike,
  options: { id?: unknown; user?: { id?: unknown } | null; body?: unknown } = {},
) => {
  const headers: Record<string, string> = {};
  const context: RotationContext = {
    params: { id: "id" in options ? options.id : MINE },
    state: { user: "user" in options ? options.user : { id: ME } },
    request: { body: options.body },
    status: 404,
    body: undefined,
    set: (field, value) => {
      headers[field] = value;
    },
  };
  await controller({ strapi }).handle(context);
  return { status: context.status, body: context.body, headers };
};

const refusal = (status: number, name: string, message: string) => ({
  data: null,
  error: { status, name, message, details: {} },
});

describe("the ingest key's rotation on Strapi", () => {
  it("gives the owner a new strong key, uncached, and stores it", async () => {
    const { strapi, rows } = fakeStrapi();
    const old = rows[0]?.ingestKey;
    const answer = await rotate(strapi);
    expect(answer.status).toBe(200);
    expect(answer.headers["Cache-Control"]).toBe("no-store");
    const { data } = answer.body as { data: { propertyId: string; ingestKey: string } };
    expect(data.propertyId).toBe(MINE);
    expect(data.ingestKey).toMatch(STRONG_KEY);
    expect(data.ingestKey).not.toBe(old);
    expect(rows[0]?.ingestKey).toBe(data.ingestKey);
  });

  it("never takes a key the client sends", async () => {
    const { strapi, rows } = fakeStrapi();
    const answer = await rotate(strapi, {
      body: { data: { ingestKey: CHOSEN }, ingestKey: CHOSEN },
    });
    expect(answer.status).toBe(200);
    expect(rows.map((row) => row.ingestKey)).not.toContain(CHOSEN);
  });

  it("answers another user's property exactly as a missing one, and changes neither", async () => {
    const { strapi, rows, updates } = fakeStrapi();
    const before = rows.map((row) => row.ingestKey);
    const theirs = await rotate(strapi, { id: THEIRS });
    const missing = await rotate(strapi, { id: MISSING });
    expect(theirs).toEqual(missing);
    expect(theirs.status).toBe(404);
    expect(theirs.body).toEqual(refusal(404, "NotFoundError", "Not Found"));
    expect(theirs.headers["Cache-Control"]).toBe("no-store");
    expect(rows.map((row) => row.ingestKey)).toEqual(before);
    expect(updates).toEqual([]);
  });

  it.each([null, {}, { id: "7" }, { id: 7.5 }])(
    "refuses a caller without a user's id (%j), as an API token has, with 403",
    async (user) => {
      const { strapi, updates } = fakeStrapi();
      const answer = await rotate(strapi, { user });
      expect(answer.status).toBe(403);
      expect(answer.body).toEqual(refusal(403, "ForbiddenError", "Forbidden"));
      expect(updates).toEqual([]);
    },
  );

  it.each([undefined, "", "a/b", "x".repeat(129), ["a"]])(
    "answers an id that names no property (%j) as a missing one",
    async (id) => {
      const { strapi } = fakeStrapi();
      expect((await rotate(strapi, { id })).status).toBe(404);
    },
  );

  it("answers a property deleted between the lookup and the update as a missing one, with no key", async () => {
    const { strapi, updates } = fakeStrapi("vanish");
    const answer = await rotate(strapi);
    expect(updates).toHaveLength(1);
    expect(answer.status).toBe(404);
    expect(answer.body).toEqual(refusal(404, "NotFoundError", "Not Found"));
    expect(answer.headers["Cache-Control"]).toBe("no-store");
  });

  it.each(["lookup", "update"] as const)(
    "answers 503 when the %s fails, and logs the error's class alone",
    async (stage) => {
      const { strapi, logged } = fakeStrapi(stage);
      const answer = await rotate(strapi);
      expect(answer.status).toBe(503);
      expect(answer.body).toEqual(refusal(503, "ServiceUnavailableError", "Service Unavailable"));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatch(
        /^RotateIngestKey: the database failed \((Error|TypeError)\); answered 503$/,
      );
    },
  );
});
