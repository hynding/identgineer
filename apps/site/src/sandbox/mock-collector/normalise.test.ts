import { describe, expect, it } from "vitest";
import {
  MAX_EVENT_AGE_MS,
  MAX_EVENT_LEAD_MS,
  normaliseEvents,
  type IngestPolicy,
} from "./normalise.ts";
import { START, eventOf } from "./test-support.ts";

const POLICY: IngestPolicy = {
  allowedEvents: new Map([
    ["plan_selected", new Set(["plan"])],
    ["newsletter_joined", new Set<string>()],
  ]),
};

const NOW = START + 60_000;
const context = { sentAt: NOW, now: NOW };

describe("the events a collector keeps of a batch it accepted", () => {
  it("keeps the event as a row: its id, name, corrected time, session, path and allowed properties", () => {
    expect(normaliseEvents([eventOf(1)], context, POLICY)).toEqual({
      stored: [
        {
          id: eventOf(1).id,
          name: "plan_selected",
          occurredAt: START + 1000,
          sessionId: "session000000000000001",
          path: "/shop/",
          properties: { plan: "pro" },
        },
      ],
      skipped: 0,
    });
  });

  it("never keeps the visitor id, and keeps only the host of a referrer", () => {
    const { stored } = normaliseEvents(
      [
        eventOf(1, {
          user: "visitor_1",
          name: "page_view",
          properties: undefined,
          referrer: "https://Search.Example.com:8443",
        }),
      ],
      context,
      POLICY,
    );
    expect(stored).toEqual([
      {
        id: eventOf(1).id,
        name: "page_view",
        occurredAt: START + 1000,
        sessionId: "session000000000000001",
        path: "/shop/",
        referrerHost: "search.example.com",
      },
    ]);
    expect(JSON.stringify(stored)).not.toContain("visitor_1");
  });

  // The CMS keeps a referrer's host only when it is a name of the shape of a domain; elsewhere null.
  it.each([
    ["https://Search.Example.com:8443", "search.example.com"],
    ["http://a.b.example.org", "a.b.example.org"],
    ["https://xn--bcher-kva.example", "xn--bcher-kva.example"],
    ["https://192.168.0.1", undefined],
    ["https://192.168.0.1:3000", undefined],
    ["https://[::1]:8080", undefined],
    ["http://localhost", undefined],
    ["http://intranet:8080", undefined],
    ["https://-bad.example.com", undefined],
    ["https://bad-.example.com", undefined],
    ["https://under_score.example.com", undefined],
    ["https://example.c", undefined],
    ["https://:8080", undefined],
    ["", undefined],
    [`https://${"a".repeat(64)}.example.com`, undefined],
    [`https://${"a.".repeat(127)}com`, undefined],
  ])("keeps the host of the referrer %s as %s", (referrer, host) => {
    const { stored } = normaliseEvents([eventOf(1, { referrer })], context, POLICY);
    expect(stored[0]?.referrerHost).toBe(host);
    expect(stored[0] !== undefined && "referrerHost" in stored[0]).toBe(host !== undefined);
  });

  it("skips an event the policy does not list, and counts it", () => {
    const result = normaliseEvents(
      [eventOf(1, { name: "gift_card_viewed" }), eventOf(2)],
      context,
      POLICY,
    );
    expect(result.stored.map((row) => row.id)).toEqual([eventOf(2).id]);
    expect(result.skipped).toBe(1);
  });

  it("drops a property the policy does not allow for the event, and keeps the event", () => {
    const { stored } = normaliseEvents(
      [eventOf(1, { properties: { plan: "pro", email: "a@b.test" } })],
      context,
      POLICY,
    );
    expect(stored[0]?.properties).toEqual({ plan: "pro" });
  });

  it("leaves no properties on an event whose allowed keys were all absent", () => {
    const { stored } = normaliseEvents(
      [eventOf(1, { properties: { email: "a@b.test" } })],
      context,
      POLICY,
    );
    expect(stored[0]).not.toHaveProperty("properties");
  });

  it("takes a page view of any property list, with no properties", () => {
    const { stored } = normaliseEvents(
      [eventOf(1, { name: "page_view", properties: { anything: 1 } })],
      context,
      POLICY,
    );
    expect(stored[0]).not.toHaveProperty("properties");
  });

  it("keeps a property named like an Object method as data, and no key reaches a prototype", () => {
    const policy: IngestPolicy = {
      allowedEvents: new Map([["plan_selected", new Set(["constructor", "__proto__"])]]),
    };
    const properties = JSON.parse('{"constructor":"x","__proto__":"y"}') as Record<string, string>;
    const { stored } = normaliseEvents([eventOf(1, { properties })], context, policy);
    expect(Object.keys(stored[0]?.properties ?? {})).toEqual(["constructor", "__proto__"]);
    expect(Object.getPrototypeOf(stored[0]?.properties)).toBe(Object.prototype);
  });

  it("cuts a path at its query and its fragment, which the tracker has already dropped", () => {
    const { stored } = normaliseEvents(
      [eventOf(1, { path: "/shop/?code=SECRET&utm=1#top" })],
      context,
      POLICY,
    );
    expect(stored[0]?.path).toBe("/shop/");
  });

  describe("the time, corrected by the difference between the collector's clock and the sender's", () => {
    it("adds the skew: a client whose clock is an hour slow sends events that are still now", () => {
      const slow = { sentAt: NOW - 3_600_000, now: NOW };
      const { stored } = normaliseEvents(
        [eventOf(1, { at: NOW - 3_600_000 - 5000 })],
        slow,
        POLICY,
      );
      expect(stored[0]?.occurredAt).toBe(NOW - 5000);
    });

    it("keeps an event exactly the age limit back and skips one a millisecond older", () => {
      const edge = NOW - MAX_EVENT_AGE_MS;
      expect(normaliseEvents([eventOf(1, { at: edge })], context, POLICY).stored).toHaveLength(1);
      expect(normaliseEvents([eventOf(1, { at: edge - 1 })], context, POLICY)).toMatchObject({
        stored: [],
        skipped: 1,
      });
    });

    it("keeps an event exactly the lead limit ahead and skips one a millisecond later", () => {
      const edge = NOW + MAX_EVENT_LEAD_MS;
      expect(normaliseEvents([eventOf(1, { at: edge })], context, POLICY).stored).toHaveLength(1);
      expect(normaliseEvents([eventOf(1, { at: edge + 1 })], context, POLICY)).toMatchObject({
        stored: [],
        skipped: 1,
      });
    });

    it("skips an event whose correction lands at the end of time or before the epoch, which no ISO date could hold", () => {
      const end = 8_640_000_000_000_000;
      const ahead = normaliseEvents([eventOf(1, { at: end })], { sentAt: 0, now: NOW }, POLICY);
      const behind = normaliseEvents([eventOf(1, { at: 0 })], { sentAt: end, now: NOW }, POLICY);
      expect([ahead.skipped, behind.skipped]).toEqual([1, 1]);
    });
  });
});
