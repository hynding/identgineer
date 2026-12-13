import { parseTrackingBatchText } from "@identgineer/tracking";
import { describe, expect, it } from "vitest";
import { loadBatchVectors } from "../../../../../packages/tracking/src/testing/batch-vectors.ts";
import { judgeBatch, type BatchRequest } from "./judge-batch.ts";
import { DEMO_WRITE_KEY } from "./limits.ts";
import { START, beaconBatchText, eventOf, fetchBatchText } from "./test-support.ts";

const anyKey = (): boolean => true;
const demoKey = (key: string): boolean => key === DEMO_WRITE_KEY;

const fetched = (body: string, overrides: Partial<BatchRequest> = {}): BatchRequest => ({
  via: "fetch",
  contentType: "application/json",
  writeKeyHeader: DEMO_WRITE_KEY,
  body,
  ...overrides,
});

describe("a batch judged as the real endpoint's validator would", () => {
  // The package's own vectors, which the SDK, the Strapi handler and the strapi-php handler are
  // each held to: the mock cannot read the wire format differently from them.
  const vectors = loadBatchVectors();

  it.each(vectors.map((vector) => [vector.name, vector] as const))(
    "%s: is accepted exactly when the shared vector says it is valid",
    (_name, vector) => {
      const verdict = judgeBatch(
        fetched(vector.body, { writeKeyHeader: "any_key_0123456789" }),
        anyKey,
      );
      const parsed = parseTrackingBatchText(vector.body);
      if (vector.valid) {
        expect(parsed.ok).toBe(true);
        expect(verdict).toEqual({
          status: 202,
          sentAt: parsed.ok ? parsed.value.sentAt : -1,
          events: parsed.ok ? parsed.value.events : [],
        });
      } else {
        expect(verdict).toEqual({
          status: 400,
          reason: parsed.ok ? "" : parsed.error,
        });
      }
    },
  );

  it("accepts a batch and hands over the events it holds, exactly as the parser read them", () => {
    const events = [eventOf(1), eventOf(2, { name: "newsletter_joined", properties: {} })];
    const verdict = judgeBatch(fetched(fetchBatchText(events)), demoKey);
    expect(verdict).toEqual({
      status: 202,
      sentAt: START,
      events: [eventOf(1), { ...eventOf(2, { name: "newsletter_joined" }), properties: {} }],
    });
  });

  it("names the field and the rule when it refuses a batch, and nothing of the value", () => {
    const body = fetchBatchText([eventOf(1, { name: "Secret Name" })]);
    expect(judgeBatch(fetched(body), demoKey)).toEqual({
      status: 400,
      reason: "events[0].name: must match [a-z][a-z0-9_]{0,63}",
    });
  });

  describe("the media type, which is judged first", () => {
    const body = fetchBatchText([eventOf(1)]);
    it.each([
      ["application/json", 202],
      ["application/json; charset=utf-8", 202],
      ["APPLICATION/JSON", 202],
      ["text/plain", 202],
      ["text/plain;charset=UTF-8", 202],
      ["application/x-www-form-urlencoded", 415],
      ["multipart/form-data; boundary=x", 415],
      ["application/jsonp", 415],
      ["text/html", 415],
      ["", 415],
    ])("%s is answered %i", (contentType, status) => {
      expect(judgeBatch(fetched(body, { contentType }), demoKey).status).toBe(status);
    });

    it("refuses a request that names no media type, and says why", () => {
      expect(judgeBatch(fetched(body, { contentType: undefined }), demoKey)).toEqual({
        status: 415,
        reason: "content type: must be application/json or text/plain",
      });
    });

    it("takes a beacon as text, which is what the browser sends a string beacon as", () => {
      const beacon = beaconBatchText([eventOf(1)]);
      expect(
        judgeBatch(
          { via: "beacon", contentType: undefined, writeKeyHeader: undefined, body: beacon },
          demoKey,
        ).status,
      ).toBe(202);
    });

    it("refuses a wrong media type before it looks at the size, the body or the key", () => {
      const huge = "x".repeat(70_000);
      expect(
        judgeBatch(fetched(huge, { contentType: "text/html", writeKeyHeader: "no" }), demoKey)
          .status,
      ).toBe(415);
    });
  });

  describe("the size, which is judged second and in bytes", () => {
    const CAP = 65_536;
    const padded = (bytes: number): string => {
      const base = fetchBatchText([eventOf(1)]);
      return `${base}${" ".repeat(bytes - base.length)}`;
    };

    it("takes a body of exactly the cap, which is valid whitespace after the batch", () => {
      expect(judgeBatch(fetched(padded(CAP)), demoKey).status).toBe(202);
    });

    it("refuses a body a byte over the cap, with a reason that names the cap", () => {
      expect(judgeBatch(fetched(padded(CAP + 1)), demoKey)).toEqual({
        status: 413,
        reason: `body: over the cap of ${String(CAP)} bytes`,
      });
    });

    it("counts bytes and not characters: fewer characters than the cap can be over it", () => {
      const text = "€".repeat(21_846);
      expect(text.length).toBeLessThan(CAP);
      expect(judgeBatch(fetched(text), demoKey).status).toBe(413);
    });

    it("refuses a body of fifty million characters without reading it, and does not throw", () => {
      expect(judgeBatch(fetched("x".repeat(50_000_000)), demoKey).status).toBe(413);
    });

    it("refuses a body that is too large before it finds it is not JSON, or has no key", () => {
      expect(
        judgeBatch(fetched("{".repeat(CAP + 1), { writeKeyHeader: undefined }), demoKey).status,
      ).toBe(413);
    });
  });

  describe("the key, which is judged after the batch", () => {
    const body = fetchBatchText([eventOf(1)]);

    it.each([
      ["a key the collector does not know", "unknown_key_0123456789"],
      ["no key", undefined],
      ["a key that cannot be one", "short"],
      ["a key with a symbol", "demo_write_key_0123456789!"],
    ])("answers %s as an unknown key, alike, and never echoes it", (_what, key) => {
      const verdict = judgeBatch(fetched(body, { writeKeyHeader: key }), demoKey);
      expect(verdict).toEqual({ status: 404, reason: "write key: unknown" });
    });

    it("takes the key of a fetch batch from the header only", () => {
      expect(judgeBatch(fetched(body), demoKey).status).toBe(202);
    });

    it("takes the key of a beacon from its body, since a beacon cannot send a header", () => {
      const beacon = {
        via: "beacon",
        contentType: undefined,
        body: beaconBatchText([eventOf(1)]),
      } as const;
      expect(judgeBatch({ ...beacon, writeKeyHeader: undefined }, demoKey).status).toBe(202);
      expect(
        judgeBatch(
          {
            ...beacon,
            writeKeyHeader: undefined,
            body: beaconBatchText([eventOf(1)], "unknown_key_0123456789"),
          },
          demoKey,
        ),
      ).toEqual({ status: 404, reason: "write key: unknown" });
    });

    it("does not take a header's key for a beacon's, nor a body's key for a fetch's", () => {
      const beacon = beaconBatchText([eventOf(1)], "unknown_key_0123456789");
      expect(
        judgeBatch(
          { via: "beacon", contentType: undefined, writeKeyHeader: DEMO_WRITE_KEY, body: beacon },
          demoKey,
        ).status,
      ).toBe(404);
    });

    it("judges a malformed batch as malformed, before it asks about the key", () => {
      expect(judgeBatch(fetched("{", { writeKeyHeader: "nope" }), demoKey)).toEqual({
        status: 400,
        reason: "body: is not JSON",
      });
    });
  });

  describe("hostile input", () => {
    const proto = Object.getOwnPropertyNames(Object.prototype).sort();

    it.each([
      ["a __proto__ key in the batch", '{"__proto__":{"polluted":true},"v":1}'],
      [
        "a __proto__ key in an event",
        `{"v":1,"sentAt":1,"transport":"fetch","events":[{"id":"AAAAAAAAAAAAAAAAAAAAAA","name":"a","at":1,"__proto__":{"polluted":true}}]}`,
      ],
      [
        "a constructor key in the properties",
        `{"v":1,"sentAt":1,"transport":"fetch","events":[{"id":"AAAAAAAAAAAAAAAAAAAAAA","name":"a","at":1,"properties":{"constructor":{"prototype":{"polluted":true}}}}]}`,
      ],
      [
        "a lone surrogate",
        `{"v":1,"sentAt":1,"transport":"fetch","events":[{"id":"AAAAAAAAAAAAAAAAAAAAAA","name":"a","at":1,"properties":{"k":"\\ud800"}}]}`,
      ],
      [
        "a control character in a name",
        `{"v":1,"sentAt":1,"transport":"fetch","events":[{"id":"AAAAAAAAAAAAAAAAAAAAAA","name":"a\\u0000","at":1}]}`,
      ],
      ["a control character in the body", `{"v":1,\u0001"sentAt":1}`],
      ["a list", "[]"],
      ["null", "null"],
      ["a number", "1e999"],
    ])("refuses %s as a malformed batch and pollutes nothing", (_what, body) => {
      const verdict = judgeBatch(fetched(body), anyKey);
      expect(verdict.status).toBe(400);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(proto);
    });

    it("keeps a property named like an Object method as the data it is", () => {
      const body = fetchBatchText([
        eventOf(1, { properties: { constructor: "x", tostring: "y" } }),
      ]);
      const verdict = judgeBatch(fetched(body), demoKey);
      expect(verdict).toEqual({
        status: 202,
        sentAt: START,
        events: [eventOf(1, { properties: { constructor: "x", tostring: "y" } })],
      });
    });
  });
});
