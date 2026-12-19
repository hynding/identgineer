import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EVENT_NAME_PATTERN,
  MAX_PATH_LENGTH,
  MAX_PROPERTIES_PER_EVENT,
  MAX_WIRE_STRING_LENGTH,
  MAX_TRACKING_BATCH_BYTES,
  PROPERTY_KEY_PATTERN,
} from "../../packages/tracking/src/wire-format.ts";
import {
  MAX_PROPERTIES_PER_ACCOUNT,
  MAX_PROPERTY_NAME_LENGTH,
} from "../../packages/tracking/src/dashboard.ts";
import { MAX_PROPERTIES_PER_OWNER } from "../protected/src/middlewares/limit-properties-per-owner.ts";
import { contentTypeNamed, loadIr, type Field } from "./model";

// The CMS stores what @identgineer/tracking sends. These checks fail when the model drifts from the
// SDK's wire format: a value the SDK sends that the CMS would refuse to store.

const ir = loadIr();
const PROPERTY_NAME_VECTORS = JSON.parse(
  readFileSync(
    new URL("../../packages/tracking/src/testing/property-name-vectors.json", import.meta.url),
    "utf8",
  ),
) as { names: { name: string; visible: boolean }[] };

const fieldIn = (fields: readonly Field[], owner: string, name: string): Field => {
  const field = fields.find((f) => f.name === name);
  if (field === undefined) throw new Error(`${owner} has no "${name}" field`);
  return field;
};

const fieldOf = (contentType: string, name: string): Field =>
  fieldIn(contentTypeNamed(ir, contentType).fields, contentType, name);

const componentField = (component: string, name: string): Field => {
  const found = ir.components.find((c) => c.name === component);
  if (found === undefined) throw new Error(`camis.json has no "${component}" component`);
  return fieldIn(found.fields, component, name);
};

const patternOf = (field: Field): RegExp => {
  if (field.pattern === undefined) throw new Error(`${field.name} has no pattern`);
  return new RegExp(field.pattern);
};

const ingestEvent = () => {
  const endpoint = ir.endpoints?.find((e) => e.name === "IngestEvent");
  if (endpoint === undefined) throw new Error("camis.json has no IngestEvent endpoint");
  return endpoint;
};

describe("Event, as the SDK sends it", () => {
  it("takes an event name by the wire's own pattern", () => {
    expect(fieldOf("Event", "name").pattern).toBe(EVENT_NAME_PATTERN.source);
  });

  it("takes events without a session or a path, as the wire allows", () => {
    expect(fieldOf("Event", "sessionId").required).not.toBe(true);
    expect(fieldOf("Event", "path").required).not.toBe(true);
  });

  it("holds a path as long as the wire's", () => {
    expect(fieldOf("Event", "path").maxLength).toBe(MAX_PATH_LENGTH);
  });

  it("de-duplicates by a unique SHA-256 in hex", () => {
    const dedupeKey = fieldOf("Event", "dedupeKey");
    expect(dedupeKey).toMatchObject({ type: "string", required: true, unique: true });
    const pattern = patternOf(dedupeKey);
    expect(pattern.test("a".repeat(64))).toBe(true);
    expect(pattern.test("A".repeat(64))).toBe(false);
    expect(pattern.test("a".repeat(63))).toBe(false);
  });
});

describe("Property, what its key may send", () => {
  it("lists its allowed events as a repeatable component", () => {
    expect(fieldOf("Property", "allowedEvents")).toMatchObject({
      type: "component",
      component: "AllowedEvent",
      repeatable: true,
    });
  });

  it("names an allowed event and its property keys by the wire's patterns", () => {
    expect(componentField("AllowedEvent", "name")).toMatchObject({
      required: true,
      pattern: EVENT_NAME_PATTERN.source,
    });
    expect(componentField("AllowedEvent", "propertyKeys")).toMatchObject({
      type: "component",
      component: "AllowedPropertyKey",
      repeatable: true,
    });
    expect(componentField("AllowedPropertyKey", "key")).toMatchObject({
      required: true,
      pattern: PROPERTY_KEY_PATTERN.source,
    });
  });

  it("lists the query parameters a path keeps, by names the URL parser leaves as they are", () => {
    expect(fieldOf("Property", "allowedQueryParams")).toMatchObject({
      type: "component",
      component: "AllowedQueryParam",
      repeatable: true,
    });
    const name = componentField("AllowedQueryParam", "name");
    expect(name.required).toBe(true);
    const pattern = patternOf(name);
    for (const valid of ["utm_source", "ref", "page.v-2"]) expect(pattern.test(valid)).toBe(true);
    for (const invalid of ["", "a b", "a=b", "a&b", "ä", "a%20"])
      expect(pattern.test(invalid)).toBe(false);
  });
});

describe("A property's removal", () => {
  it.each(["Event", "ConsentRecord"])(
    "takes its %s rows with it, as the account's deletion takes its properties",
    (contentType) => {
      expect(fieldOf(contentType, "property")).toMatchObject({
        type: "relation",
        target: "Property",
        required: true,
        onDelete: "cascade",
      });
    },
  );
});

describe("Property's name", () => {
  // What String.prototype.trim removes, which the property manager trims a name of.
  const BLANKS = [
    "",
    " ",
    "\t\n\r\f\v",
    "\u00a0",
    "\u3000",
    "\u2000\u200a",
    "\u2028\u2029",
    "\ufeff",
  ];

  it("refuses a name of blanks alone, as the site's manager does, and takes any other", () => {
    // Strapi tests the pattern as a RegExp without flags; strapi-php with /u, held in PHPUnit.
    const pattern = patternOf(fieldOf("Property", "name"));
    for (const blank of BLANKS) expect(pattern.test(blank), JSON.stringify(blank)).toBe(false);
    for (const name of ["Shop", " Shop ", "\u00a0é", "店"])
      expect(pattern.test(name), name).toBe(true);
  });

  it("refuses a name with no visible character in the basic plane, as the shared vectors say", () => {
    const pattern = patternOf(fieldOf("Property", "name"));
    const outsideTheBasicPlane = /[\u{10000}-\u{10ffff}]/u;
    for (const { name, visible } of PROPERTY_NAME_VECTORS.names) {
      if (outsideTheBasicPlane.test(name)) continue;
      expect(pattern.test(name), JSON.stringify(name)).toBe(visible);
    }
  });

  it("checks a name for a visible character on its create and update routes, answering in words", () => {
    expect(ir.middlewares).toContainEqual({
      name: "RequireVisiblePropertyName",
      contentType: "Property",
      actions: ["create", "update"],
    });
  });
});

describe("IngestEvent's declared guards", () => {
  it("refuses a body larger than the SDK may send", () => {
    expect(ingestEvent().maxBodyBytes).toBe(MAX_TRACKING_BATCH_BYTES);
  });

  it("accepts exactly the SDK's two body types: fetch's JSON and a beacon's text", () => {
    expect(ingestEvent().accepts).toEqual(["application/json", "text/plain"]);
  });

  it("answers browsers on any origin with exactly the SDK's request headers", () => {
    expect(ingestEvent().crossOrigin).toEqual({ headers: ["Content-Type", "X-Idg-Write-Key"] });
  });

  it("throttles each client address", () => {
    const perMinute = ingestEvent().throttle?.perMinute ?? 0;
    expect(Number.isInteger(perMinute) && perMinute > 0).toBe(true);
  });
});

describe("Event.properties", () => {
  // The most bytes the JSON of the SDK's largest properties can take, as JavaScript writes it: each
  // property a quoted key of 64 characters, a colon and a comma, and a quoted string whose every
  // code point JSON.stringify can write as an escape of six bytes (a control character, a lone
  // surrogate); no number, boolean or null is longer than such a string.
  const LARGEST = 2 + MAX_PROPERTIES_PER_EVENT * (2 + 64 + 2 + 2 + MAX_WIRE_STRING_LENGTH * 6);

  it("is bounded in bytes by the wire format's largest properties", () => {
    expect(fieldOf("Event", "properties").maxBytes).toBe(LARGEST);
  });
});

describe("the property manager of @identgineer/tracking/dashboard", () => {
  it("checks a name against the model's length, and knows the account's limit", () => {
    expect(fieldOf("Property", "name").maxLength).toBe(MAX_PROPERTY_NAME_LENGTH);
    expect(MAX_PROPERTIES_PER_OWNER).toBe(MAX_PROPERTIES_PER_ACCOUNT);
  });
});
