import type { BrowserContext, Route } from "@playwright/test";
import { createFakeIdentityApi, type FakeIdentityApi } from "@identgineer/identity/testing";
import { BACKEND_ORIGIN, BACKEND_SITE_PORT, TRACKING_KEY } from "./port";

/** The address of the build with a backend, which the account's suites open their pages at. */
export const BACKEND_SITE = `http://127.0.0.1:${String(BACKEND_SITE_PORT)}`;

export const PASSWORD = "correct horse battery staple";
export const ADA = { username: "ada", email: "ada@example.com", password: PASSWORD };

/** A property of the fake CMS, owned by the account whose address it names. */
export interface FakeProperty {
  readonly documentId: string;
  name: string;
  readonly domain: string;
  readonly owner: string;
  readonly ingestKey: string;
}

/** The most properties the fake lets one account hold, as the CMS's LimitPropertiesPerOwner. */
const MAX_PROPERTIES = 25;

export interface FakeEvent {
  readonly documentId: string;
  readonly property: string;
  readonly name: string;
  readonly occurredAt: string;
  readonly path?: string | null;
  readonly properties?: Readonly<Record<string, unknown>> | null;
}

/**
 * What the fake answers in place of its own answer: a status with a body (JSON unless `raw` is
 * given as the body's text), a dropped connection, or an answer that waits for `release`.
 */
export type FakeAnswer =
  | {
      readonly status: number;
      readonly body?: unknown;
      readonly raw?: string;
      readonly contentType?: string;
    }
  | "abort"
  | { readonly after: Promise<void>; readonly then: FakeAnswer };

interface Override {
  readonly method: string;
  readonly path: RegExp;
  readonly answer: FakeAnswer;
  readonly lasting: boolean;
}

const SERIES_LENGTH = { "24h": 24, "7d": 7, "30d": 30 } as const;
type Range = keyof typeof SERIES_LENGTH;

/** A series of `length` counts that sums to `total`, rising and falling, the same for the same arguments. */
export function seriesOf(total: number, length: number): number[] {
  const weights = Array.from({ length }, (_, index) => 2 + Math.sin(index * 1.3) + (index % 3) / 2);
  const sum = weights.reduce((a, b) => a + b, 0);
  const series = weights.map((weight) => Math.floor((total * weight) / sum));
  let left = total - series.reduce((a, b) => a + b, 0);
  for (let index = 0; left > 0; index = (index + 1) % length, left -= 1) {
    series[index] = (series[index] ?? 0) + 1;
  }
  return series;
}

/**
 * The figures of a property over a range: as many page views as the property has events at
 * tenfold, its events, and as many visitors as a third of the page views, against a range before
 * with fewer.
 */
function summaryOf(property: string, range: Range, events: number) {
  const length = SERIES_LENGTH[range];
  const scale = range === "24h" ? 1 : range === "7d" ? 7 : 30;
  const pageViews = events * 10 * scale;
  const visitors = Math.floor(pageViews / 3);
  return {
    propertyId: property,
    range,
    visitors: {
      value: visitors,
      previous: Math.floor(visitors * 0.8),
      series: seriesOf(visitors, length),
    },
    pageViews: {
      value: pageViews,
      previous: Math.floor(pageViews * 1.25),
      series: seriesOf(pageViews, length),
    },
    events: {
      value: events * scale,
      previous: events * scale,
      series: seriesOf(events * scale, length),
    },
  };
}

const json = (status: number, body: unknown): FakeAnswer => ({ status, body });
const notFound = (): FakeAnswer =>
  json(404, { data: null, error: { status: 404, name: "NotFoundError", message: "Not Found" } });
const unauthorized = (): FakeAnswer =>
  json(401, {
    data: null,
    error: { status: 401, name: "UnauthorizedError", message: "Missing or invalid credentials" },
  });

/**
 * The CMS a test's pages talk to, answered in the browser: users-permissions by the identity
 * package's own fake (its cookie jar stands for the browser's, sent on credentialed requests,
 * which the identity client marks with `X-Requested-With`), the dashboard's content API as Strapi
 * answers it, each user seeing only their own properties and events, and the ingestion route, whose
 * every request is kept as it came for the test to read. CORS is answered as the CMS answers it for
 * the site's origin, credentials included.
 */
export async function fakeBackend(context: BrowserContext) {
  const identity: FakeIdentityApi = createFakeIdentityApi({
    baseUrl: BACKEND_ORIGIN,
    httpOnlyCookies: true,
    allowedOrigins: [BACKEND_SITE],
  });
  /** Every request to the ingestion route: its headers, as the browser sent them, and its body. */
  const ingested: { headers: Record<string, string>; body: string }[] = [];
  const properties: FakeProperty[] = [];
  const events: FakeEvent[] = [];
  const overrides: Override[] = [];
  /** Every request the page sent the backend, by method and path. */
  const requests: { method: string; path: string; search: string }[] = [];
  let next = 1;

  const owner = async (authorization: string | undefined): Promise<string | undefined> => {
    if (authorization === undefined) return undefined;
    const response = await identity.fetch(`${BACKEND_ORIGIN}/api/users/me`, {
      headers: { Authorization: authorization },
    });
    if (response.status !== 200) return undefined;
    return ((await response.json()) as { email: string }).email;
  };

  const own = (email: string, documentId: string): FakeProperty | undefined =>
    properties.find((property) => property.documentId === documentId && property.owner === email);

  const page = (query: URLSearchParams, rows: readonly unknown[]) => {
    const number = Number(query.get("pagination[page]") ?? "1");
    const size = Number(query.get("pagination[pageSize]") ?? "25");
    return {
      data: rows.slice((number - 1) * size, number * size),
      meta: {
        pagination: {
          page: number,
          pageSize: size,
          pageCount: Math.ceil(rows.length / size),
          total: rows.length,
        },
      },
    };
  };

  /** The fields a request asked for (`fields[n]`), with the ids, as the content API answers them. */
  const fieldsOf = (property: FakeProperty, query: URLSearchParams): Record<string, unknown> => {
    const asked = [...query.entries()]
      .filter(([key]) => key.startsWith("fields["))
      .map(([, value]) => value);
    const all: Record<string, unknown> = {
      name: property.name,
      domain: property.domain,
      ingestKey: property.ingestKey,
    };
    return {
      documentId: property.documentId,
      ...Object.fromEntries(
        Object.entries(all).filter(([key]) => asked.length === 0 || asked.includes(key)),
      ),
    };
  };

  const newKey = (): string => `pk_fake${String(next++).padStart(36, "0")}`;

  /** A create, rename or remove of the caller's property, as the CMS answers it. */
  const write = (method: string, url: URL, email: string, body: string | undefined): FakeAnswer => {
    const data = (JSON.parse(body ?? "{}") as { data?: Record<string, unknown> }).data ?? {};
    if ("owner" in data || "ingestKey" in data) {
      return json(400, { data: null, error: { status: 400, name: "ValidationError" } });
    }
    if (method === "POST" && url.pathname === "/api/properties") {
      if (properties.filter((property) => property.owner === email).length >= MAX_PROPERTIES) {
        return json(409, { data: null, error: { status: 409, name: "ConflictError" } });
      }
      const property: FakeProperty = {
        documentId: `prop${String(next++).padStart(4, "0")}`,
        name: String(data.name),
        domain: String(data.domain),
        owner: email,
        ingestKey: newKey(),
      };
      properties.push(property);
      return json(201, { data: fieldsOf(property, url.searchParams), meta: {} });
    }
    const id = /^\/api\/properties\/([^/]+)$/.exec(url.pathname)?.[1] ?? "";
    const found = own(email, id);
    if (method === "DELETE") {
      // Another account's property: 204, and nothing goes, as camis answers.
      if (found === undefined) return { status: 204 };
      // Its events go with it (cms/camis.json's onDelete).
      for (let index = events.length - 1; index >= 0; index -= 1) {
        if (events[index]?.property === id) events.splice(index, 1);
      }
      properties.splice(properties.indexOf(found), 1);
      return { status: 204 };
    }
    if (method !== "PUT" || found === undefined) return notFound();
    found.name = String(data.name);
    return json(200, { data: fieldsOf(found, url.searchParams), meta: {} });
  };

  const dashboard = async (
    method: string,
    url: URL,
    authorization: string | undefined,
    body: string | undefined,
  ): Promise<FakeAnswer> => {
    const email = await owner(authorization);
    if (email === undefined) return unauthorized();
    if (method !== "GET") return write(method, url, email, body);
    const query = url.searchParams;
    if (url.pathname === "/api/properties") {
      const rows = properties
        .filter((property) => property.owner === email)
        .map(({ documentId, name, domain }) => ({ documentId, name, domain }));
      return json(200, page(query, rows));
    }
    const property = /^\/api\/properties\/([^/]+)$/.exec(url.pathname);
    if (property !== null) {
      const found = own(email, property[1] ?? "");
      return found === undefined ? notFound() : json(200, { data: fieldsOf(found, query) });
    }
    const summary = /^\/api\/properties\/([^/]+)\/summary$/.exec(url.pathname);
    if (summary !== null) {
      const found = own(email, summary[1] ?? "");
      const range = query.get("range");
      if (found === undefined) return notFound();
      if (range !== "24h" && range !== "7d" && range !== "30d") return json(400, { data: null });
      const count = events.filter((event) => event.property === found.documentId).length;
      return json(200, { data: summaryOf(found.documentId, range, count) });
    }
    if (url.pathname === "/api/events") {
      const id = query.get("filters[property][documentId][$eq]") ?? "";
      const [field, direction] = (query.get("sort[0]") ?? "occurredAt:desc").split(":");
      const sign = direction === "asc" ? 1 : -1;
      const rows = events
        .filter((event) => event.property === id && own(email, id) !== undefined)
        .sort((a, b) => {
          const key = field === "name" ? "name" : "occurredAt";
          return sign * (a[key].localeCompare(b[key]) || a.documentId.localeCompare(b.documentId));
        })
        .map(({ documentId, name, occurredAt, path, properties }) => ({
          documentId,
          name,
          occurredAt,
          path,
          properties,
        }));
      return json(200, page(query, rows));
    }
    return notFound();
  };

  const takeOverride = (method: string, path: string): FakeAnswer | undefined => {
    const index = overrides.findIndex(
      (override) => override.method === method && override.path.test(path),
    );
    if (index === -1) return undefined;
    const override = overrides[index];
    if (override !== undefined && !override.lasting) overrides.splice(index, 1);
    return override?.answer;
  };

  const cors = {
    "Access-Control-Allow-Origin": BACKEND_SITE,
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };

  const fulfil = async (route: Route, answer: FakeAnswer): Promise<void> => {
    if (answer === "abort") {
      await route.abort("failed");
      return;
    }
    if ("after" in answer) {
      await answer.after;
      await fulfil(route, answer.then);
      return;
    }
    await route.fulfill({
      status: answer.status,
      headers: { ...cors, "Content-Type": answer.contentType ?? "application/json" },
      body: answer.raw ?? (answer.body === undefined ? "" : JSON.stringify(answer.body)),
    });
  };

  const fromResponse = async (response: Response): Promise<FakeAnswer> => ({
    status: response.status,
    raw: await response.text(),
    contentType: response.headers.get("Content-Type") ?? "application/json",
  });

  await context.route(`${BACKEND_ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const headers = request.headers();
    if (method === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE",
          "Access-Control-Allow-Headers": headers["access-control-request-headers"] ?? "",
        },
      });
      return;
    }
    requests.push({ method, path: url.pathname, search: url.search });
    const override = takeOverride(method, url.pathname);
    if (override !== undefined) {
      await fulfil(route, override);
      return;
    }
    const body = request.postData() ?? undefined;
    if (url.pathname === "/api/ingest/events") {
      ingested.push({ headers, body: body ?? "" });
      const accepted = method === "POST" && headers["x-idg-write-key"] === TRACKING_KEY;
      await route.fulfill({ status: accepted ? 202 : 401, headers: cors, body: "" });
      return;
    }
    if (/^\/api\/(properties|events)(\/|$)/.test(url.pathname)) {
      await fulfil(route, await dashboard(method, url, headers.authorization, body));
      return;
    }
    const response = await identity.fetch(url.href, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      credentials: headers["x-requested-with"] === undefined ? "omit" : "include",
    });
    await fulfil(route, await fromResponse(response));
  });

  return {
    identity,
    ingested,
    requests,
    /** The paths of the page views the ingestion route was sent, in order. */
    pageViews: (): string[] =>
      ingested.flatMap(({ body }) =>
        (JSON.parse(body) as { events: { type?: string; path?: string }[] }).events.map(
          (event) => event.path ?? "",
        ),
      ),
    /** Adds an account and returns it; Ada by default. */
    addUser: (user: { username: string; email: string; password: string } = ADA) => {
      identity.addUser(user);
      return user;
    },
    /** Signs the browser in, as a sign-in in another tab would: the refresh cookie is in the jar. */
    signIn: async (user: { email: string; password: string } = ADA): Promise<void> => {
      const response = await identity.fetch(`${BACKEND_ORIGIN}/api/auth/local`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "identgineer" },
        body: JSON.stringify({ identifier: user.email, password: user.password }),
        credentials: "include",
      });
      if (response.status !== 200)
        throw new Error(`signing in answered ${String(response.status)}`);
    },
    /**
     * Asks for a change of the account's address, as the profile does, from a session of its own,
     * and gives the code of the link the new address is sent.
     */
    askEmailChange: async (email: string, user = ADA): Promise<string> => {
      const signedIn = await identity.fetch(`${BACKEND_ORIGIN}/api/auth/local`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "identgineer" },
        body: JSON.stringify({ identifier: user.email, password: user.password }),
      });
      const { jwt } = (await signedIn.json()) as { jwt: string };
      const asked = await identity.fetch(`${BACKEND_ORIGIN}/api/account/email-change`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "identgineer",
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({ email, password: user.password }),
      });
      if (asked.status !== 200) {
        throw new Error(`asking for a change of address answered ${String(asked.status)}`);
      }
      return identity.emailChangeCode(email) ?? "";
    },
    addProperty: (
      property: Omit<FakeProperty, "documentId" | "owner" | "ingestKey"> & {
        owner?: string;
        ingestKey?: string;
      },
    ) => {
      const documentId = `prop${String(next++).padStart(4, "0")}`;
      properties.push({ owner: ADA.email, ingestKey: newKey(), ...property, documentId });
      return documentId;
    },
    /** The account's properties as the fake holds them, keys included. */
    properties: (email: string = ADA.email): readonly FakeProperty[] =>
      properties.filter((property) => property.owner === email),
    /** The events the fake holds for a property. */
    eventsOf: (property: string): readonly FakeEvent[] =>
      events.filter((event) => event.property === property),
    /** Adds `count` events to a property, a minute apart and newest first by their number. */
    addEvents: (property: string, count: number, make?: (index: number) => Partial<FakeEvent>) => {
      for (let index = 0; index < count; index += 1) {
        events.push({
          documentId: `evt${String(next++).padStart(5, "0")}`,
          property,
          name: index % 3 === 0 ? "signup" : "page_view",
          occurredAt: new Date(Date.UTC(2026, 10, 1, 12, 0) - index * 60_000).toISOString(),
          path: `/pricing/${String(index)}`,
          ...make?.(index),
        });
      }
    },
    /** Answers the next request whose path matches in place of the fake, or every one if lasting. */
    respond: (method: string, path: RegExp, answer: FakeAnswer, lasting = false): void => {
      overrides.push({ method, path, answer, lasting });
    },
    /** A gate a held answer waits on, and the function that opens it. */
    gate: (): { after: Promise<void>; release: () => void } => {
      let release = (): void => undefined;
      const after = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { after, release };
    },
  };
}

export type FakeBackend = Awaited<ReturnType<typeof fakeBackend>>;
