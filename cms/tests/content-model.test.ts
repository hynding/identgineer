import { describe, expect, it } from "vitest";
import { contentTypeNamed, loadIr, readCmsText, type Field } from "./model";

const ir = loadIr();
const OWNED = ["Profile", "BrandKit", "Property"];
/** Types that belong to a property, and so to its owner, through the relation alone. */
const OF_A_PROPERTY = ["Event", "ConsentRecord"];
const INGESTED = ["Event", "ConsentRecord"];

/** Field names that would hold identifying data the tracking model must never keep. */
const IDENTIFYING =
  /(^ip$|^ip[A-Z]|ipAddress|address|userAgent|agent|^ua$|email|phone|fingerprint|cookie|latitude|longitude|geo|city|postcode|zip|fullName|firstName|lastName)/i;

const fieldOf = (contentType: string, name: string): Field => {
  const field = contentTypeNamed(ir, contentType).fields.find((f) => f.name === name);
  if (field === undefined) throw new Error(`${contentType} has no "${name}" field`);
  return field;
};

const matcher = (contentType: string, name: string): RegExp => {
  const { pattern } = fieldOf(contentType, name);
  if (pattern === undefined) throw new Error(`${contentType}.${name} has no pattern`);
  return new RegExp(pattern);
};

describe("camis.json", () => {
  it("is version 1 of the IR", () => {
    expect(ir.version).toBe(1);
  });

  it("declares the built-in user and media library", () => {
    expect(contentTypeNamed(ir, "User").builtin).toBe("user");
    expect(contentTypeNamed(ir, "File").builtin).toBe("file");
  });

  it.each(OWNED)("gives %s a required owner relation to the built-in user", (contentType) => {
    const owner = fieldOf(contentType, "owner");
    expect(owner.type).toBe("relation");
    expect(owner.target).toBe("User");
    expect(["manyToOne", "oneToOne"]).toContain(owner.relationKind);
    expect(owner.required).toBe(true);
  });

  it.each(OF_A_PROPERTY)(
    "gives %s a required property and no owner of its own, which a grant reads through the property",
    (contentType) => {
      const property = fieldOf(contentType, "property");
      expect([property.type, property.target, property.relationKind, property.required]).toEqual([
        "relation",
        "Property",
        "manyToOne",
        true,
      ]);
      expect(contentTypeNamed(ir, contentType).fields.map((f) => f.name)).not.toContain("owner");
    },
  );

  it("keeps one profile per user", () => {
    expect(fieldOf("Profile", "owner").relationKind).toBe("oneToOne");
  });

  it.each(["Page", "NavigationItem"])("serves %s read-only through its content API", (name) => {
    expect(contentTypeNamed(ir, name).options?.apiActions).toEqual(["list", "read"]);
  });

  // camis makes Strapi's pluralName (the API's path) the plural's kebab case and keeps the
  // collection as the table's name: a space in either is a schema Strapi refuses to start with.
  it.each(
    ir.contentTypes
      .filter((ct) => ct.builtin === undefined)
      .map((ct) => [ct.name, (ct as { names?: { plural?: string; collection?: string } }).names]),
  )("names %s's plural and collection as Strapi takes them", (_name, names) => {
    expect(names?.plural).toMatch(/^[A-Z][A-Za-z]*$/);
    expect(names?.collection).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it("opens no content API action to the public by type option", () => {
    expect(ir.contentTypes.filter((ct) => ct.options?.publicApiActions !== undefined)).toEqual([]);
  });
});

describe("tracking data minimisation", () => {
  it.each(INGESTED)("%s has no field that could identify a visitor", (contentType) => {
    const names = contentTypeNamed(ir, contentType).fields.map((f) => f.name);
    expect(names.filter((name) => IDENTIFYING.test(name))).toEqual([]);
  });

  it.each(INGESTED)("%s has no email field", (contentType) => {
    expect(contentTypeNamed(ir, contentType).fields.filter((f) => f.type === "email")).toEqual([]);
  });

  it("would flag the identifying names it guards against", () => {
    for (const name of ["ip", "ipAddress", "userAgent", "ua", "email", "fingerprint", "city"]) {
      expect(IDENTIFYING.test(name)).toBe(true);
    }
  });

  // The handler keeps only the query parameters the property allows (tracking-model.test.ts).
  it("keeps an event's path origin-relative and without a fragment", () => {
    const path = matcher("Event", "path");
    expect(path.test("/pricing")).toBe(true);
    expect(path.test("/pricing?utm_source=news")).toBe(true);
    expect(path.test("/docs#install")).toBe(false);
    expect(path.test("/a b")).toBe(false);
    expect(path.test("https://example.com/pricing")).toBe(false);
  });

  it("keeps only the referrer's host", () => {
    const host = matcher("Event", "referrerHost");
    expect(host.test("news.example.com")).toBe(true);
    expect(host.test("https://news.example.com/story?id=1")).toBe(false);
    expect(host.test("news.example.com/story")).toBe(false);
  });

  it("keeps a profile's language to a BCP 47 tag of at most 35 characters, defaulting to en", () => {
    const language = fieldOf("Profile", "language") as Field & {
      default?: string;
      maxLength?: number;
    };
    expect(language.maxLength).toBe(35);
    expect(language.default).toBe("en");
    const tag = matcher("Profile", "language");
    for (const valid of ["en", "nl-NL", "zh-Hant-TW", "es-419"]) expect(tag.test(valid)).toBe(true);
    for (const invalid of ["english", "EN", "en_US", "en-nl"])
      expect(tag.test(invalid)).toBe(false);
  });

  it("keeps country as a two-letter code only", () => {
    const country = matcher("Event", "country");
    expect(country.test("NL")).toBe(true);
    expect(country.test("Amsterdam")).toBe(false);
  });

  it.each([
    ["Event", "sessionId"],
    ["ConsentRecord", "subjectId"],
  ])("takes %s.%s as an opaque random token, not an email", (contentType, name) => {
    const token = matcher(contentType, name);
    expect(token.test("3f9a0c4e7b1d2a6f8e0c")).toBe(true);
    expect(token.test("someone@example.com")).toBe(false);
    expect(token.test("short")).toBe(false);
  });
});

describe("event ingestion", () => {
  const endpoints = ir.endpoints ?? [];

  it.each(INGESTED)("serves %s read-only through its content API", (contentType) => {
    expect(contentTypeNamed(ir, contentType).options?.apiActions).toEqual(["list", "read"]);
  });

  it("writes Event through a public POST /ingest/events endpoint", () => {
    const endpoint = endpoints.find((e) => e.contentType === "Event");
    expect(endpoint).toMatchObject({ method: "POST", path: "/ingest/events", public: true });
  });

  // The SDK keeps consent in the browser and sends no record, so nothing writes ConsentRecord. The
  // one other public endpoint takes an emailed token, which is its credential.
  it("has no public endpoint other than event ingestion and an address change's confirmation", () => {
    expect(endpoints.filter((e) => e.public === true).map((e) => e.name)).toEqual([
      "IngestEvent",
      "ConfirmEmailChange",
    ]);
  });

  it("has no endpoint that writes consent records", () => {
    expect(endpoints.filter((e) => e.contentType === "ConsentRecord")).toEqual([]);
  });

  it("has one endpoint that reads: the property summary", () => {
    expect(endpoints.filter((e) => e.method !== "POST").map((e) => e.name)).toEqual([
      "PropertySummary",
    ]);
  });

  it("names a property with 1 to 80 characters, so an empty name is refused as a long one is", () => {
    const name = fieldOf("Property", "name");
    expect([name.required, name.minLength, name.maxLength]).toEqual([true, 1, 80]);
  });

  it("scopes ingestion by a unique, prefixed public key of 32 or more random characters", () => {
    const key = fieldOf("Property", "ingestKey");
    expect(key.unique).toBe(true);
    const pattern = matcher("Property", "ingestKey");
    expect(pattern.test(`pk_${"a".repeat(32)}`)).toBe(true);
    expect(pattern.test(`pk_${"a".repeat(31)}`)).toBe(false);
    expect(pattern.test(`sk_${"a".repeat(40)}`)).toBe(false);
    expect(key.minLength).toBe(35);
  });

  it("owns the ingest key on the server: a client need not send it, and may not", () => {
    // Not required, so a create without one passes validation; the beforeCreate hook issues it.
    expect(fieldOf("Property", "ingestKey").required).not.toBe(true);
    expect(ir.hooks).toContainEqual(
      expect.objectContaining({
        name: "IssueIngestKey",
        trigger: "beforeCreate",
        contentType: "Property",
        output: [{ name: "ingestKey", type: "string" }],
      }),
    );
    // The server alone writes it: a body naming it is refused, and the admin form shows it disabled.
    expect(fieldOf("Property", "ingestKey").writable).toBe(false);
  });

  it("holds an account's properties to a limit around their create route alone", () => {
    expect(ir.middlewares).toEqual([
      { name: "LimitPropertiesPerOwner", contentType: "Property", actions: ["create"] },
    ]);
  });

  it("allows only https origins on a property", () => {
    const origin = new RegExp(
      ir.components.find((c) => c.name === "AllowedOrigin")?.fields.find((f) => f.name === "origin")
        ?.pattern ?? "(?!)",
    );
    expect(origin.test("https://www.example.com")).toBe(true);
    expect(origin.test("https://localhost.example:8443")).toBe(true);
    expect(origin.test("http://www.example.com")).toBe(false);
    expect(origin.test("*")).toBe(false);
    expect(origin.test("https://www.example.com/path")).toBe(false);
  });

  it("refuses an origin a browser never sends, so each listed origin can match an Origin header", () => {
    const origin = new RegExp(
      ir.components.find((c) => c.name === "AllowedOrigin")?.fields.find((f) => f.name === "origin")
        ?.pattern ?? "(?!)",
    );
    // A browser leaves the scheme's default port out and writes a port without leading zeros.
    expect(origin.test("https://www.example.com:443")).toBe(false);
    expect(origin.test("https://www.example.com:0443")).toBe(false);
    expect(origin.test("https://www.example.com:08443")).toBe(false);
    expect(origin.test("https://www.example.com:4430")).toBe(true);
    expect(origin.test("https://www.example.com:8443")).toBe(true);
    expect(origin.test("https://WWW.example.com")).toBe(false);
  });

  it("lists a name under localhost for local testing, but not localhost, an address or an IDN TLD", () => {
    const origin = new RegExp(
      ir.components.find((c) => c.name === "AllowedOrigin")?.fields.find((f) => f.name === "origin")
        ?.pattern ?? "(?!)",
    );
    expect(origin.test("https://shop.localhost:5173")).toBe(true);
    expect(origin.test("https://localhost:5173")).toBe(false);
    expect(origin.test("https://127.0.0.1:5173")).toBe(false);
    expect(origin.test("https://xn--bcher-kva.example")).toBe(true);
    expect(origin.test("https://shop.xn--p1ai")).toBe(false);
  });
});

describe("the dashboard's reads", () => {
  const summary = () => {
    const endpoint = (ir.endpoints ?? []).find((e) => e.name === "PropertySummary");
    if (endpoint === undefined) throw new Error("camis.json has no PropertySummary endpoint");
    return endpoint;
  };

  it("summarises one property at GET /properties/:id/summary, for signed-in callers only", () => {
    expect(summary()).toMatchObject({
      contentType: "Property",
      method: "GET",
      path: "/properties/:id/summary",
    });
    expect(summary().public).not.toBe(true);
  });

  it("throttles the summary per client address, as it costs two grouped queries", () => {
    const perMinute = summary().throttle?.perMinute ?? 0;
    expect(Number.isInteger(perMinute) && perMinute > 0).toBe(true);
  });

  it("takes no body and answers no other origin", () => {
    expect(summary().accepts).toBeUndefined();
    expect(summary().maxBodyBytes).toBeUndefined();
    expect(summary().crossOrigin).toBeUndefined();
  });

  // The key only de-duplicates ingestion; a reader learns nothing from it and could match it
  // against a guessed event id to tell which events a visitor sent.
  it("keeps an event's dedupe key out of every API answer, filter and sort", () => {
    expect(fieldOf("Event", "dedupeKey").private).toBe(true);
  });

  it("keeps everything else the dashboard shows readable", () => {
    for (const name of ["name", "occurredAt", "sessionId", "path", "properties"]) {
      expect(fieldOf("Event", name).private, name).not.toBe(true);
    }
  });
});

describe("the ingest key's rotation", () => {
  const rotation = () => {
    const endpoint = (ir.endpoints ?? []).find((e) => e.name === "RotateIngestKey");
    if (endpoint === undefined) throw new Error("camis.json has no RotateIngestKey endpoint");
    return endpoint;
  };

  it("replaces a property's key at POST /properties/:id/ingest-key, for signed-in callers only", () => {
    expect(rotation()).toMatchObject({
      contentType: "Property",
      method: "POST",
      path: "/properties/:id/ingest-key",
    });
    expect(rotation().public).not.toBe(true);
  });

  it("throttles rotation per client address, and answers no other origin", () => {
    const perMinute = rotation().throttle?.perMinute ?? 0;
    expect(Number.isInteger(perMinute) && perMinute > 0 && perMinute <= 10).toBe(true);
    expect(rotation().crossOrigin).toBeUndefined();
  });

  // The new key is the server's: the handler reads no body, so a client cannot choose one.
  it("takes no body", () => {
    expect(rotation().accepts).toBeUndefined();
    expect(rotation().maxBodyBytes).toBeUndefined();
  });
});

describe("an account's change of address", () => {
  const endpoint = (name: string) => {
    const found = (ir.endpoints ?? []).find((e) => e.name === name);
    if (found === undefined) throw new Error(`camis.json has no ${name} endpoint`);
    return found;
  };

  it("keeps each pending change as an EmailChange its account owns, read and cancelled through its content API alone", () => {
    const owner = fieldOf("EmailChange", "owner");
    expect([owner.type, owner.target, owner.relationKind, owner.required]).toEqual([
      "relation",
      "User",
      "manyToOne",
      true,
    ]);
    expect(contentTypeNamed(ir, "EmailChange").options?.apiActions).toEqual([
      "list",
      "read",
      "delete",
    ]);
  });

  it("lets the server alone write a change: its address, its token's hash, the password it was asked with and its expiry", () => {
    for (const name of ["newEmail", "tokenHash", "passwordFingerprint", "expiresAt"]) {
      expect(
        [fieldOf("EmailChange", name).writable, fieldOf("EmailChange", name).required],
        name,
      ).toEqual([false, true]);
    }
    expect(fieldOf("EmailChange", "newEmail").type).toBe("email");
    expect(fieldOf("EmailChange", "expiresAt").type).toBe("dateTime");
  });

  // A SHA-256 in hex: the token itself is only ever in the mail.
  it("keeps the token's hash and the password's fingerprint out of every answer, and each hash unique", () => {
    for (const name of ["tokenHash", "passwordFingerprint"]) {
      const field = fieldOf("EmailChange", name);
      expect([field.private, field.minLength, field.maxLength], name).toEqual([true, 64, 64]);
    }
    expect(fieldOf("EmailChange", "tokenHash").unique).toBe(true);
  });

  it("starts and resends a change at POST /account/email-change and /account/email-change/resend, for signed-in callers only", () => {
    expect(endpoint("RequestEmailChange")).toMatchObject({
      contentType: "EmailChange",
      method: "POST",
      path: "/account/email-change",
      accepts: ["application/json"],
    });
    expect(endpoint("ResendEmailChange")).toMatchObject({
      contentType: "EmailChange",
      method: "POST",
      path: "/account/email-change/resend",
    });
    expect(endpoint("RequestEmailChange").public).not.toBe(true);
    expect(endpoint("ResendEmailChange").public).not.toBe(true);
    // A resend reads no body: it sends the pending change's address again, whatever is asked.
    expect(endpoint("ResendEmailChange").accepts).toBeUndefined();
  });

  it("confirms a change at a public POST /account/email-change/confirm, whose credential is the emailed token", () => {
    expect(endpoint("ConfirmEmailChange")).toMatchObject({
      contentType: "EmailChange",
      method: "POST",
      path: "/account/email-change/confirm",
      public: true,
      accepts: ["application/json"],
    });
  });

  it.each(["RequestEmailChange", "ResendEmailChange", "ConfirmEmailChange"])(
    "throttles %s per client address to at most 10 a minute, bounds its body and answers no other origin",
    (name) => {
      const perMinute = endpoint(name).throttle?.perMinute ?? 0;
      expect(Number.isInteger(perMinute) && perMinute > 0 && perMinute <= 10).toBe(true);
      expect(endpoint(name).crossOrigin).toBeUndefined();
      if (endpoint(name).accepts !== undefined) {
        expect(endpoint(name).maxBodyBytes ?? Infinity).toBeLessThanOrEqual(8192);
      }
    },
  );
});

describe("media", () => {
  // The types CAMIS_UPLOAD_ALLOWED_TYPES lets in (.env.example) and protected/public/.htaccess serves.
  const IMAGES = ["image/png", "image/jpeg", "image/webp"];

  it("Profile.avatar links images only, of the types uploads take", () => {
    expect(fieldOf("Profile", "avatar").allowedTypes).toEqual(["image"]);
    expect(fieldOf("Profile", "avatar").mimeTypes).toEqual(IMAGES);
  });

  it("an SEO share image links images only, of the types uploads take", () => {
    const shareImage = ir.components
      .find((c) => c.name === "Seo")
      ?.fields.find((f) => f.name === "shareImage");
    expect(shareImage?.mimeTypes).toEqual(IMAGES);
  });

  it("names the types uploads take in .env.example", () => {
    const allowed = /^CAMIS_UPLOAD_ALLOWED_TYPES=(.*)$/m.exec(readCmsText(".env.example"))?.[1];
    expect(allowed?.split(",")).toEqual(IMAGES);
  });
});

describe("an account's last change of credentials", () => {
  it("is kept on the account by the server alone, and out of every answer", () => {
    expect(fieldOf("User", "credentialsChangedAt")).toEqual({
      type: "dateTime",
      name: "credentialsChangedAt",
      private: true,
      writable: false,
    });
  });
});
