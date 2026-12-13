import { describe, expect, it } from "vitest";
import { createTracker } from "@identgineer/tracking";
import { DEMO_ACTIONS, DEMO_EVENTS, DEMO_POLICY } from "./demo-events.ts";

describe("the events the demo declares", () => {
  it("are three, each with the types of its properties, and the page view the tracker has of its own", () => {
    expect(DEMO_EVENTS).toEqual({
      plan_selected: { properties: { plan: "string" } },
      newsletter_joined: { properties: {} },
      checkout_started: { properties: { items: "number", express: "boolean" } },
    });
  });

  it("are the events and property keys the collector keeps, and no others", () => {
    expect([...DEMO_POLICY.allowedEvents].map(([name, keys]) => [name, [...keys]])).toEqual([
      ["plan_selected", ["plan"]],
      ["newsletter_joined", []],
      ["checkout_started", ["items", "express"]],
    ]);
  });

  it("are declarations a tracker accepts", () => {
    expect(() =>
      createTracker({
        endpoint: "https://collector.demo.invalid/x",
        writeKey: "demo_write_key_0123456789",
        events: DEMO_EVENTS,
        localStorage: null,
        sessionStorage: null,
        fetch: null,
        sendBeacon: null,
        crossTab: null,
      }),
    ).not.toThrow();
  });
});

describe("the actions the page offers", () => {
  it("are six, with the two that show a drop last, each named for what it does", () => {
    expect(DEMO_ACTIONS.map((action) => [action.id, action.label])).toEqual([
      ["plan", "Choose the Pro plan"],
      ["newsletter", "Join the newsletter"],
      ["checkout", "Start checkout"],
      ["pricing", "View the pricing page"],
      ["undeclared", "Record an event that was never declared"],
      ["disallowed", "Record a plan with an email address"],
    ]);
  });

  it("carry what they record: declared events with declared values, a page view with a path", () => {
    const byId = Object.fromEntries(DEMO_ACTIONS.map((action) => [action.id, action]));
    expect(byId.plan).toEqual(
      expect.objectContaining({
        kind: "event",
        name: "plan_selected",
        properties: { plan: "pro" },
      }),
    );
    expect(byId.checkout).toEqual(
      expect.objectContaining({ properties: { items: 3, express: false } }),
    );
    expect(byId.pricing).toEqual(expect.objectContaining({ kind: "page", path: "/pricing/" }));
  });

  it("show a drop each: an event no declaration lists, and a property its event does not declare", () => {
    const byId = Object.fromEntries(DEMO_ACTIONS.map((action) => [action.id, action]));
    expect(Object.hasOwn(DEMO_EVENTS, (byId.undeclared as { name: string }).name)).toBe(false);
    const disallowed = byId.disallowed as { name: string; properties: Record<string, unknown> };
    const declared = Object.keys(DEMO_EVENTS.plan_selected.properties);
    expect(Object.keys(disallowed.properties).filter((key) => !declared.includes(key))).toEqual([
      "email",
    ]);
  });
});
