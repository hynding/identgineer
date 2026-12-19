import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CmsPropertyError,
  createCmsPropertyManager,
  isVisiblePropertyName,
  MAX_PROPERTIES_PER_ACCOUNT,
  MAX_PROPERTY_NAME_LENGTH,
  type CmsDashboardFetch,
  type CmsPropertyErrorCode,
  type CmsPropertyManager,
} from "./dashboard.ts";

// The CMS property manager against a fake of the CMS's REST answers, which answer as camis' do on
// both targets: a property of another account is 404 to read or update, a delete of one is 204
// that deletes nothing, a delete of the caller's takes its events with it (cms/camis.json's
// onDelete), and a list of events holds the caller's alone. What it sends, what it accepts back, and how every refusal maps to a code.

const BASE = "https://cms.example.com/backend";
const PROPERTY_NAME_VECTORS = JSON.parse(
  readFileSync(new URL("./testing/property-name-vectors.json", import.meta.url), "utf8"),
) as { names: { name: string; visible: boolean }[] };
const KEY = `pk_${"A1b2".repeat(10)}`;
const OTHER_KEY = `pk_${"Z9y8".repeat(10)}`;

interface Row {
  documentId: string;
  name: string;
  domain: string;
  ingestKey: string;
  owner: "me" | "them";
  events: number;
}

interface Sent {
  readonly method: string;
  readonly url: URL;
  readonly init: RequestInit;
  readonly body: unknown;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });

const refusal = (status: number, name: string, message: string): Response =>
  json({ data: null, error: { status, name, message, details: {} } }, status);

/** What a row answers for the fields asked, as both targets answer `fields[n]`. */
const picked = (row: Row, url: URL): Record<string, unknown> => {
  const asked = [...url.searchParams.entries()]
    .filter(([key]) => key.startsWith("fields["))
    .map(([, value]) => value);
  const all: Record<string, unknown> = {
    id: 7,
    documentId: row.documentId,
    name: row.name,
    domain: row.domain,
    ingestKey: row.ingestKey,
  };
  if (asked.length === 0) return all;
  return Object.fromEntries(
    Object.entries(all).filter(
      ([key]) => key === "id" || key === "documentId" || asked.includes(key),
    ),
  );
};

const fakeCms = (rows: Row[] = []) => {
  const sent: Sent[] = [];
  let created = 0;
  const fetch: CmsDashboardFetch = async (input, init) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    sent.push({ method, url, init, body });
    await Promise.resolve();
    const path = url.pathname.replace("/backend", "");
    const id = /^\/api\/properties\/([^/]+)$/.exec(path)?.[1];
    const row = rows.find((candidate) => candidate.documentId === id && candidate.owner === "me");
    if (method === "POST" && path === "/api/properties") {
      const data = (body as { data: { name: string; domain: string } }).data;
      if (rows.filter((candidate) => candidate.owner === "me").length >= 25) {
        return refusal(409, "ConflictError", "An account holds at most 25 properties");
      }
      created += 1;
      const added: Row = {
        documentId: `created${String(created).padStart(17, "0")}`,
        name: data.name,
        domain: data.domain,
        ingestKey: KEY,
        owner: "me",
        events: 0,
      };
      rows.push(added);
      return json({ data: picked(added, url), meta: {} }, 201);
    }
    if (method === "GET" && path === "/api/events") {
      const of = url.searchParams.get("filters[property][documentId][$eq]");
      const counted = rows.find(
        (candidate) => candidate.documentId === of && candidate.owner === "me",
      );
      const total = counted?.events ?? 0;
      const pageSize = Number(url.searchParams.get("pagination[pageSize]"));
      return json({
        data:
          total === 0
            ? []
            : [{ id: 1, documentId: "event00000000000000000001", name: "page_view" }],
        meta: { pagination: { page: 1, pageSize, pageCount: Math.ceil(total / pageSize), total } },
      });
    }
    if (id === undefined) return refusal(404, "NotFoundError", "Not Found");
    if (method === "DELETE") {
      if (row === undefined) return new Response(null, { status: 204 });
      rows.splice(rows.indexOf(row), 1);
      return new Response(null, { status: 204 });
    }
    if (row === undefined) return refusal(404, "NotFoundError", "Not Found");
    if (method === "PUT") row.name = (body as { data: { name: string } }).data.name;
    return json({ data: picked(row, url), meta: {} });
  };
  return { fetch, sent, rows };
};

const mine = (index: number, events = 0): Row => ({
  documentId: `mine${String(index).padStart(20, "0")}`,
  name: `Site ${String(index)}`,
  domain: `site${String(index)}.example.com`,
  ingestKey: KEY,
  owner: "me",
  events,
});

const theirs: Row = {
  documentId: "theirs000000000000000001",
  name: "Their site",
  domain: "theirs.example.com",
  ingestKey: OTHER_KEY,
  owner: "them",
  events: 0,
};

const managerOver = (fetch: CmsDashboardFetch): CmsPropertyManager =>
  createCmsPropertyManager({ baseUrl: BASE, fetch });

const codeOf = async (promise: Promise<unknown>): Promise<CmsPropertyErrorCode> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CmsPropertyError) return error.code;
    throw error;
  }
  throw new Error("expected a rejection");
};

const answering =
  (response: () => Response | Promise<Response>): CmsDashboardFetch =>
  async () =>
    response();

describe("createCmsPropertyManager", () => {
  it("holds the model's limits: 80 characters a name, 25 properties an account", () => {
    expect([MAX_PROPERTY_NAME_LENGTH, MAX_PROPERTIES_PER_ACCOUNT]).toEqual([80, 25]);
  });

  it("creates a property for its domain's https origin and gives back its key once, with it", async () => {
    const cms = fakeCms();
    const created = await managerOver(cms.fetch).createProperty({
      name: "  Shop  ",
      domain: "shop.example.com",
    });
    expect(created).toEqual({
      property: {
        id: "created00000000000000001",
        name: "Shop",
        origin: "https://shop.example.com",
      },
      ingestKey: KEY,
    });
    const [request] = cms.sent;
    expect(request?.method).toBe("POST");
    expect(request?.url.pathname).toBe("/backend/api/properties");
    expect([...(request?.url.searchParams.entries() ?? [])]).toEqual([
      ["fields[0]", "name"],
      ["fields[1]", "domain"],
      ["fields[2]", "ingestKey"],
    ]);
    // Never an owner or a key: the CMS sets the owner from the session and issues the key.
    expect(request?.body).toEqual({
      data: {
        name: "Shop",
        domain: "shop.example.com",
        allowedOrigins: [{ origin: "https://shop.example.com" }],
      },
    });
    expect(request?.init).toMatchObject({
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
    });
  });

  it("refuses a name or a domain the CMS would refuse, sending nothing", async () => {
    const cms = fakeCms();
    const manager = managerOver(cms.fetch);
    const invalid: [unknown, unknown][] = [
      ["", "shop.example.com"],
      ["   ", "shop.example.com"],
      ["a".repeat(81), "shop.example.com"],
      // 41 characters outside the basic plane: 82 UTF-16 units, past what Strapi counts.
      ["😀".repeat(41), "shop.example.com"],
      [42, "shop.example.com"],
      ["Shop", "https://shop.example.com"],
      ["Shop", "Shop.Example.com"],
      ["Shop", "localhost"],
      ["Shop", `${"a".repeat(63)}.`.repeat(4) + "com"],
      ["Shop", undefined],
    ];
    for (const [name, domain] of invalid) {
      expect(
        await codeOf(manager.createProperty({ name, domain } as { name: string; domain: string })),
      ).toBe("invalid-request");
    }
    expect(await codeOf(manager.createProperty(null as never))).toBe("invalid-request");
    expect(cms.sent).toEqual([]);
    await manager.createProperty({ name: "😀".repeat(40), domain: "shop.example.com" });
    expect(cms.sent).toHaveLength(1);
  });

  it("refuses a name with no visible character, as the CMS does, and takes any name with one", async () => {
    const cms = fakeCms();
    const manager = managerOver(cms.fetch);
    for (const { name, visible } of PROPERTY_NAME_VECTORS.names) {
      expect(isVisiblePropertyName(name), JSON.stringify(name)).toBe(visible);
      if (visible) continue;
      expect(
        await codeOf(manager.createProperty({ name, domain: "shop.example.com" })),
        JSON.stringify(name),
      ).toBe("invalid-request");
    }
    expect(cms.sent).toEqual([]);
  });

  it("answers an account at its limit as limit-reached", async () => {
    const cms = fakeCms(Array.from({ length: 25 }, (_, index) => mine(index)));
    expect(
      await codeOf(
        managerOver(cms.fetch).createProperty({ name: "One more", domain: "more.example.com" }),
      ),
    ).toBe("limit-reached");
  });

  it("refuses a created property answered without a well-formed key", async () => {
    for (const ingestKey of [undefined, "", "sk_live_secret", `pk_${"a".repeat(31)}`, 42]) {
      const fetch = answering(() =>
        json(
          {
            data: {
              id: 1,
              documentId: "created00000000000000001",
              name: "Shop",
              domain: "shop.example.com",
              ingestKey,
            },
            meta: {},
          },
          201,
        ),
      );
      expect(
        await codeOf(
          managerOver(fetch).createProperty({ name: "Shop", domain: "shop.example.com" }),
        ),
      ).toBe("invalid-response");
    }
  });

  it("renames the caller's property, asking back for its name and domain and not its key", async () => {
    const cms = fakeCms([mine(1)]);
    const renamed = await managerOver(cms.fetch).renameProperty(mine(1).documentId, " Renamed ");
    expect(renamed).toEqual({
      id: mine(1).documentId,
      name: "Renamed",
      origin: "https://site1.example.com",
    });
    const [request] = cms.sent;
    expect(request?.method).toBe("PUT");
    expect(request?.body).toEqual({ data: { name: "Renamed" } });
    expect([...(request?.url.searchParams.entries() ?? [])]).toEqual([
      ["fields[0]", "name"],
      ["fields[1]", "domain"],
    ]);
    expect(cms.rows[0]?.name).toBe("Renamed");
  });

  it("answers another account's property and a missing one alike, as not-found, changing neither", async () => {
    const cms = fakeCms([mine(1), theirs]);
    const manager = managerOver(cms.fetch);
    const missing = "missing00000000000000001";
    for (const id of [theirs.documentId, missing]) {
      expect(await codeOf(manager.renameProperty(id, "Mine now"))).toBe("not-found");
      expect(await codeOf(manager.revealIngestKey(id))).toBe("not-found");
      expect(await codeOf(manager.removeProperty(id))).toBe("not-found");
    }
    expect(theirs.name).toBe("Their site");
    // A remove looks first, so a stranger's property is never sent a delete.
    expect(cms.sent.filter((request) => request.method === "DELETE")).toEqual([]);
  });

  it("reads the key on purpose, asking for that field alone", async () => {
    const cms = fakeCms([mine(1)]);
    expect(await managerOver(cms.fetch).revealIngestKey(mine(1).documentId)).toBe(KEY);
    const [request] = cms.sent;
    expect(request?.method).toBe("GET");
    expect(request?.url.pathname).toBe(`/backend/api/properties/${mine(1).documentId}`);
    expect([...(request?.url.searchParams.entries() ?? [])]).toEqual([["fields[0]", "ingestKey"]]);
    expect(request?.init.cache).toBe("no-store");
  });

  it("removes the caller's property, events and all", async () => {
    const cms = fakeCms([mine(1), mine(2, 3)]);
    const manager = managerOver(cms.fetch);
    await manager.removeProperty(mine(2).documentId);
    expect(cms.rows.map((row) => row.documentId)).toEqual([mine(1).documentId]);
  });

  it("counts the events a removal would take with it, asking for one row and its total", async () => {
    const cms = fakeCms([mine(1), mine(2, 1234), theirs]);
    const manager = managerOver(cms.fetch);
    expect(await manager.countEvents(mine(2).documentId)).toBe(1234);
    expect(await manager.countEvents(mine(1).documentId)).toBe(0);
    // The CMS lists the caller's events alone: another account's property counts none.
    expect(await manager.countEvents(theirs.documentId)).toBe(0);
    const request = cms.sent[0];
    expect(request?.method).toBe("GET");
    expect(request?.url.pathname).toBe("/backend/api/events");
    expect([...(request?.url.searchParams.entries() ?? [])]).toEqual([
      ["filters[property][documentId][$eq]", mine(2).documentId],
      ["pagination[pageSize]", "1"],
      ["fields[0]", "name"],
    ]);
    expect(request?.init.cache).toBe("no-store");
    expect(await codeOf(manager.countEvents("../etc"))).toBe("invalid-request");
    expect(cms.sent).toHaveLength(3);
  });

  it("refuses a count the CMS did not answer as a list's total", async () => {
    const answers = [
      json({ data: [], meta: {} }),
      json({ data: [], meta: { pagination: { page: 1, pageSize: 1, pageCount: 1, total: -1 } } }),
      json({ data: [], meta: { pagination: { page: 1, pageSize: 25, pageCount: 0, total: 0 } } }),
      json({ data: [], meta: { pagination: { page: 1, pageSize: 1, pageCount: 2, total: 2.5 } } }),
    ];
    for (const answer of answers) {
      const manager = managerOver(answering(() => answer));
      expect(await codeOf(manager.countEvents(mine(1).documentId))).toBe("invalid-response");
    }
    const refused = managerOver(answering(() => refusal(403, "ForbiddenError", "Forbidden")));
    expect(await codeOf(refused.countEvents(mine(1).documentId))).toBe("not-found");
  });

  it("refuses an id that names no property, sending nothing", async () => {
    const cms = fakeCms();
    const manager = managerOver(cms.fetch);
    for (const id of ["", "../users/me", "a b", "x".repeat(129), 7, undefined]) {
      expect(await codeOf(manager.renameProperty(id as string, "Name"))).toBe("invalid-request");
      expect(await codeOf(manager.revealIngestKey(id as string))).toBe("invalid-request");
      expect(await codeOf(manager.removeProperty(id as string))).toBe("invalid-request");
    }
    expect(await codeOf(manager.renameProperty(mine(1).documentId, ""))).toBe("invalid-request");
    expect(cms.sent).toEqual([]);
  });

  it("maps every refusal to a code, and never puts what the CMS said or the key in a message", async () => {
    const cases: [() => Response, CmsPropertyErrorCode][] = [
      [
        () => refusal(401, "UnauthorizedError", "Missing or invalid credentials"),
        "unauthenticated",
      ],
      [() => refusal(403, "ForbiddenError", "Forbidden"), "unavailable"],
      [() => refusal(400, "ValidationError", `name ${KEY}`), "refused"],
      [() => refusal(429, "RateLimitError", "Too Many Requests"), "unavailable"],
      [() => refusal(503, "ServiceUnavailableError", "Service Unavailable"), "unavailable"],
      [
        () => new Response("<html>", { status: 200, headers: { "Content-Type": "text/html" } }),
        "invalid-response",
      ],
      [() => json({ data: {}, extra: KEY }), "invalid-response"],
    ];
    for (const [response, code] of cases) {
      const manager = managerOver(answering(response));
      try {
        await manager.createProperty({ name: "Shop", domain: "shop.example.com" });
        throw new Error("expected a rejection");
      } catch (error) {
        expect(error).toBeInstanceOf(CmsPropertyError);
        expect((error as CmsPropertyError).code).toBe(code);
        expect((error as Error).message).not.toContain(KEY);
        expect((error as Error).message).not.toContain("Missing");
        expect((error as Error).message.startsWith("createProperty: ")).toBe(true);
      }
    }
  });

  it("answers a fetch that throws as unavailable, and one refused for no session as unauthenticated", async () => {
    const offline: CmsDashboardFetch = () => Promise.reject(new TypeError("Failed to fetch"));
    const signedOut: CmsDashboardFetch = () =>
      Promise.reject(Object.assign(new Error("no session"), { code: "unauthorized" }));
    expect(await codeOf(managerOver(offline).revealIngestKey(mine(1).documentId))).toBe(
      "unavailable",
    );
    expect(await codeOf(managerOver(signedOut).revealIngestKey(mine(1).documentId))).toBe(
      "unauthenticated",
    );
  });

  it("takes only an https base URL (http on localhost), and a fetch", () => {
    const fetch = fakeCms().fetch;
    expect(() => createCmsPropertyManager({ baseUrl: "http://cms.example.com", fetch })).toThrow(
      TypeError,
    );
    expect(() => createCmsPropertyManager({ baseUrl: BASE, fetch: undefined as never })).toThrow(
      TypeError,
    );
    expect(() =>
      createCmsPropertyManager({ baseUrl: "http://localhost:1337", fetch }),
    ).not.toThrow();
  });
});
