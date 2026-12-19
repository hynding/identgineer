import {
  DOCUMENT_ID,
  DOMAIN,
  MAX_DOMAIN_LENGTH,
  own,
  readPagination,
  readProperty,
} from "./cms-dashboard-records.ts";
import type { CmsDashboardFetch, CmsTrackedProperty } from "./cms-dashboard-types.ts";
import {
  codeOf,
  discard,
  envelope,
  invalidResponse,
  isResponseLike,
  parseBaseUrl,
  readJson,
  Refusal,
} from "./cms-http.ts";
import {
  CmsPropertyError,
  type CmsPropertyErrorCode,
  type CmsPropertyMethod,
} from "./cms-property-error.ts";

/** Property.name's maxLength in cms/camis.json, counted in UTF-16 units as Strapi counts. */
export const MAX_PROPERTY_NAME_LENGTH = 80;
/** The most properties the CMS lets one account hold (LimitPropertiesPerOwner). */
export const MAX_PROPERTIES_PER_ACCOUNT = 25;

// Property.ingestKey's pattern in cms/camis.json.
const INGEST_KEY = /^pk_[A-Za-z0-9]{32,61}$/;
const MAX_ANSWER_BYTES = 16 * 1024;

export interface CmsPropertyManagerOptions {
  /** The CMS's address: `https:`, or `http:` on localhost. */
  readonly baseUrl: string;
  /** Sends the signed-in user's requests with their credentials: `authorizedFetch` in production. */
  readonly fetch: CmsDashboardFetch;
}

export interface CmsNewProperty {
  readonly name: string;
  /** The site's host name, such as `shop.example.com`; its `https://` origin may send events. */
  readonly domain: string;
}

export interface CmsCreatedProperty {
  readonly property: CmsTrackedProperty;
  /** The new property's ingest key, for the tracking snippet. */
  readonly ingestKey: string;
}

export interface CmsPropertyManager {
  readonly createProperty: (property: CmsNewProperty) => Promise<CmsCreatedProperty>;
  readonly renameProperty: (propertyId: string, name: string) => Promise<CmsTrackedProperty>;
  /** Removes the property with its events and consent records, which the CMS deletes with it. */
  readonly removeProperty: (propertyId: string) => Promise<void>;
  /**
   * How many events the property holds, which its removal deletes: the total of a one-row list of
   * them. The CMS lists the caller's events alone, so another account's property counts none.
   */
  readonly countEvents: (propertyId: string) => Promise<number>;
  /** The property's ingest key, read on purpose: no other call asks for it. */
  readonly revealIngestKey: (propertyId: string) => Promise<string>;
}

interface Call {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly fields: readonly string[];
  readonly body?: unknown;
  readonly aboutProperty: boolean;
  /** Parameters before the fields asked for. */
  readonly query?: readonly (readonly [string, string])[];
}

// What reads as nothing in a name: controls and white space up to U+00A0, then the
// default-ignorable characters (zero-width spaces, direction marks, a soft hyphen, fillers,
// variation selectors, tags, shorthand format controls), the other white space, the blank braille
// pattern and the object replacement character, and below, marks and format characters. The CMS
// refuses a name of these alone (RequireVisiblePropertyName, testing/property-name-vectors.json).
const INVISIBLE: readonly (readonly [number, number])[] = [
  [0x0000, 0x0020],
  [0x007f, 0x00a0],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffc],
  [0x1bca0, 0x1bca3],
  [0xe0000, 0xe0fff],
];

// A mark has no base character to sit on alone, and a format character shows nothing itself.
const MARK_OR_FORMAT = /^[\p{M}\p{Cf}]$/u;

const isInvisible = (character: string): boolean => {
  const point = character.codePointAt(0) ?? 0;
  return (
    INVISIBLE.some(([first, last]) => point >= first && point <= last) ||
    MARK_OR_FORMAT.test(character)
  );
};

/** Whether a property's name holds a character a reader sees, as the CMS requires. */
export function isVisiblePropertyName(name: string): boolean {
  // Code point by code point: a character beyond U+FFFF is one range lookup, not two halves.
  for (const character of name) if (!isInvisible(character)) return true;
  return false;
}

/** A trimmed name the model takes, or a refusal. */
function checkName(name: unknown): string {
  if (typeof name !== "string") throw new Refusal("invalid-request");
  const trimmed = name.trim();
  if (!isVisiblePropertyName(trimmed) || trimmed.length > MAX_PROPERTY_NAME_LENGTH) {
    throw new Refusal("invalid-request");
  }
  return trimmed;
}

function checkDomain(domain: unknown): string {
  if (typeof domain !== "string" || domain.length > MAX_DOMAIN_LENGTH || !DOMAIN.test(domain)) {
    throw new Refusal("invalid-request");
  }
  return domain;
}

function checkPropertyId(propertyId: unknown): string {
  if (typeof propertyId !== "string" || !DOCUMENT_ID.test(propertyId)) {
    throw new Refusal("invalid-request");
  }
  return propertyId;
}

/**
 * What a refused write means. 403 and 404 are one answer for a property, so a stranger's id and a
 * missing one cannot be told apart. 409 is the account's limit; 400 a change the CMS refused.
 */
function failureCode(status: number, aboutProperty: boolean): CmsPropertyErrorCode {
  if (status === 401) return "unauthenticated";
  if ((status === 403 || status === 404) && aboutProperty) return "not-found";
  if (status === 409) return "limit-reached";
  if (status === 400) return "refused";
  return "unavailable";
}

const propertyOf = (data: unknown): CmsTrackedProperty => {
  const property = readProperty(data);
  if (property === undefined) throw invalidResponse();
  return property;
};

const keyOf = (data: unknown): string => {
  const key = own(data, "ingestKey");
  if (typeof key !== "string" || !INGEST_KEY.test(key)) throw invalidResponse();
  return key;
};

/**
 * Creates, renames and removes the signed-in user's properties through the CMS's content API, on
 * both targets, and reads a property's ingest key when asked. The CMS sets the owner from the
 * session and issues the key; nothing here sends either. It asks back only for the fields it
 * shows, so the key travels in the answer to a create and to `revealIngestKey` alone. Ownership is
 * the CMS's (`cms/roles.json`): another account's property answers as a missing one. Keeps no
 * state between calls and caches nothing.
 */
export function createCmsPropertyManager(options: CmsPropertyManagerOptions): CmsPropertyManager {
  const base = parseBaseUrl(options.baseUrl);
  if (typeof options.fetch !== "function") throw new TypeError("fetch must be a function");
  const send: CmsDashboardFetch = options.fetch;
  const prefix = `${base.origin}${base.pathname.replace(/\/+$/, "")}`;

  /** The answer's data and meta, or undefined for a delete; a refusal for anything else. */
  const answer = async (request: Call): Promise<{ data: unknown; meta: unknown } | undefined> => {
    const query = new URLSearchParams();
    for (const [key, value] of request.query ?? []) query.append(key, value);
    request.fields.forEach((field, index) => {
      query.append(`fields[${String(index)}]`, field);
    });
    const search = query.toString();
    const headers: Record<string, string> = { Accept: "application/json" };
    if (request.body !== undefined) headers["Content-Type"] = "application/json";
    let response: unknown;
    try {
      response = await send(`${prefix}${request.path}${search === "" ? "" : `?${search}`}`, {
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      });
    } catch (error) {
      throw new Refusal(codeOf(error) === "unauthorized" ? "unauthenticated" : "unavailable");
    }
    if (!isResponseLike(response)) throw invalidResponse();
    const { status } = response;
    if (request.method === "DELETE" && (status === 204 || status === 200)) {
      discard(response);
      return undefined;
    }
    if (status !== 200 && !(status === 201 && request.method === "POST")) {
      discard(response);
      throw new Refusal(failureCode(status, request.aboutProperty));
    }
    return envelope(await readJson(response, MAX_ANSWER_BYTES));
  };

  /** The answer's data, or undefined for a delete. */
  const call = async (request: Call): Promise<unknown> => (await answer(request))?.data;

  const guarded =
    <Args extends unknown[], Result>(
      method: CmsPropertyMethod,
      operation: (...args: Args) => Promise<Result>,
    ) =>
    async (...args: Args): Promise<Result> => {
      try {
        return await operation(...args);
      } catch (error) {
        throw new CmsPropertyError(
          method,
          error instanceof Refusal ? error.code : "invalid-response",
        );
      }
    };

  const pathOf = (propertyId: unknown): string => `/api/properties/${checkPropertyId(propertyId)}`;

  return Object.freeze({
    createProperty: guarded(
      "createProperty",
      async (property: CmsNewProperty): Promise<CmsCreatedProperty> => {
        const name = checkName(own(property, "name"));
        const domain = checkDomain(own(property, "domain"));
        const data = await call({
          method: "POST",
          path: "/api/properties",
          fields: ["name", "domain", "ingestKey"],
          body: { data: { name, domain, allowedOrigins: [{ origin: `https://${domain}` }] } },
          aboutProperty: false,
        });
        return { property: propertyOf(data), ingestKey: keyOf(data) };
      },
    ),

    renameProperty: guarded(
      "renameProperty",
      async (propertyId: string, name: string): Promise<CmsTrackedProperty> => {
        const path = pathOf(propertyId);
        const data = await call({
          method: "PUT",
          path,
          fields: ["name", "domain"],
          body: { data: { name: checkName(name) } },
          aboutProperty: true,
        });
        const renamed = propertyOf(data);
        if (renamed.id !== propertyId) throw invalidResponse();
        return renamed;
      },
    ),

    removeProperty: guarded("removeProperty", async (propertyId: string): Promise<void> => {
      const path = pathOf(propertyId);
      // The CMS answers a delete of another account's property 204 and deletes nothing, so the
      // property is looked at first: a stranger's is not-found, as everywhere else.
      const found = await call({ method: "GET", path, fields: ["name"], aboutProperty: true });
      if (own(found, "documentId") !== propertyId) throw invalidResponse();
      await call({ method: "DELETE", path, fields: [], aboutProperty: true });
    }),

    countEvents: guarded("countEvents", async (propertyId: string): Promise<number> => {
      const asked = { page: 1, pageSize: 1 };
      const answered = await answer({
        method: "GET",
        path: "/api/events",
        query: [
          ["filters[property][documentId][$eq]", checkPropertyId(propertyId)],
          ["pagination[pageSize]", String(asked.pageSize)],
        ],
        fields: ["name"],
        aboutProperty: true,
      });
      const rows = answered?.data;
      if (!Array.isArray(rows)) throw invalidResponse();
      const pagination = readPagination(answered?.meta, asked, rows.length);
      if (pagination === undefined) throw invalidResponse();
      return pagination.total;
    }),

    revealIngestKey: guarded("revealIngestKey", async (propertyId: string): Promise<string> => {
      const path = pathOf(propertyId);
      const data = await call({ method: "GET", path, fields: ["ingestKey"], aboutProperty: true });
      if (own(data, "documentId") !== propertyId) throw invalidResponse();
      return keyOf(data);
    }),
  });
}
