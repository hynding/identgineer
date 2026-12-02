import { DashboardError, type StatSummary } from "@identgineer/components";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_RANGE,
  FAILURE_TEXT,
  RANGE_LABELS,
  dashboardChoice,
  dashboardSearch,
  failureCode,
  latestOnly,
  statFigures,
} from "./dashboard-state";

const PROPERTIES = [
  { id: "shop", name: "Shop", origin: "https://shop.example.com" },
  { id: "blog", name: "Blog", origin: "https://blog.example.com" },
];

describe("the property and range the dashboard shows", () => {
  it("is the first property over seven days when the address names neither", () => {
    expect(DEFAULT_RANGE).toBe("7d");
    expect(dashboardChoice("", PROPERTIES)).toEqual({ propertyId: "shop", range: "7d" });
  });

  it("is what the address names, when it is one of the visitor's properties and a range there is", () => {
    expect(dashboardChoice("?property=blog&range=30d", PROPERTIES)).toEqual({
      propertyId: "blog",
      range: "30d",
    });
    expect(dashboardChoice("?range=24h", PROPERTIES)).toEqual({ propertyId: "shop", range: "24h" });
  });

  it.each([
    ["a property that is not the visitor's", "?property=someone-else"],
    ["markup", "?property=%3Cscript%3E"],
    ["a property named twice", "?property=blog&property=shop"],
  ])("falls back to the first property for %s", (_, search) => {
    expect(dashboardChoice(search, PROPERTIES).propertyId).toBe("shop");
  });

  it.each(["1y", "7D", "", "7d7d"])("falls back to seven days for the range %j", (range) => {
    expect(dashboardChoice(`?range=${range}`, PROPERTIES).range).toBe("7d");
  });

  it("is no property when the visitor has none", () => {
    expect(dashboardChoice("?property=shop", [])).toEqual({ propertyId: undefined, range: "7d" });
  });

  it("is written back to the address so a reload or a shared link shows the same", () => {
    expect(dashboardSearch({ propertyId: "blog", range: "30d" })).toBe("?property=blog&range=30d");
    expect(dashboardSearch({ propertyId: undefined, range: "7d" })).toBe("?range=7d");
    expect(
      dashboardChoice(dashboardSearch({ propertyId: "blog", range: "24h" }), PROPERTIES),
    ).toEqual({ propertyId: "blog", range: "24h" });
  });

  it("names each range for the picker", () => {
    expect(RANGE_LABELS).toEqual({
      "24h": "Last 24 hours",
      "7d": "Last 7 days",
      "30d": "Last 30 days",
    });
  });
});

const SUMMARY: StatSummary = {
  propertyId: "shop",
  range: "7d",
  visitors: { value: 1200, previous: 1000, series: [100, 200, 150, 250, 200, 150, 150] },
  pageViews: { value: 4800, previous: 6000, series: [600, 700, 650, 750, 700, 700, 700] },
  events: { value: 0, previous: 0, series: [0, 0, 0, 0, 0, 0, 0] },
};

describe("the figures of a summary", () => {
  it("are visitors, page views and events, each with its change against the range before", () => {
    expect(statFigures(SUMMARY)).toEqual([
      {
        label: "Visitors",
        value: "1,200",
        delta: "20%",
        direction: "up",
        period: "vs the 7 days before",
        series: [100, 200, 150, 250, 200, 150, 150],
        seriesLabel: "Visitors per day, last 7 days",
      },
      {
        label: "Page views",
        value: "4,800",
        delta: "20%",
        direction: "down",
        period: "vs the 7 days before",
        series: [600, 700, 650, 750, 700, 700, 700],
        seriesLabel: "Page views per day, last 7 days",
      },
      {
        label: "Events",
        value: "0",
        delta: "0%",
        direction: "flat",
        period: "vs the 7 days before",
        series: [0, 0, 0, 0, 0, 0, 0],
        seriesLabel: "Events per day, last 7 days",
      },
    ]);
  });

  it("say no change where there was nothing before to compare with", () => {
    const [visitors] = statFigures({
      ...SUMMARY,
      range: "24h",
      visitors: { value: 5, series: [5] },
    });
    expect(visitors).toEqual({
      label: "Visitors",
      value: "5",
      direction: "flat",
      series: [5],
      seriesLabel: "Visitors per hour, last 24 hours",
    });
    const [, pageViews] = statFigures({
      ...SUMMARY,
      pageViews: { value: 9, previous: 0, series: [9] },
    });
    expect(pageViews).toMatchObject({ direction: "up" });
    expect(pageViews).not.toHaveProperty("delta");
  });

  it("round the change to a whole percent and group large figures", () => {
    const [visitors] = statFigures({
      ...SUMMARY,
      range: "30d",
      visitors: { value: 1_234_567, previous: 1_000_000, series: [] },
    });
    expect(visitors).toMatchObject({
      value: "1,234,567",
      delta: "23%",
      period: "vs the 30 days before",
    });
  });
});

describe("a failure to read the dashboard", () => {
  it("is known by its code, and anything else is the server out of reach", () => {
    expect(failureCode(new DashboardError("not-found", "x"))).toBe("not-found");
    expect(
      failureCode(
        Object.assign(new Error("y"), { name: "DashboardError", code: "unauthenticated" }),
      ),
    ).toBe("unauthenticated");
    expect(failureCode(new Error("<b>server text</b>"))).toBe("unavailable");
    expect(failureCode({ code: "made-up" })).toBe("unavailable");
    expect(failureCode(undefined)).toBe("unavailable");
  });

  it("is said in fixed words, never the server's", () => {
    expect(FAILURE_TEXT).toEqual({
      unauthenticated: "Your session has ended. Sign in again to see your properties.",
      forbidden: "This property is not one of yours, or it no longer exists.",
      "not-found": "This property is not one of yours, or it no longer exists.",
      unavailable: "The server could not be reached, or it is busy. Try again in a moment.",
      "invalid-request": "That could not be asked for. Reload the page and try again.",
      "invalid-response": "The server's answer could not be read. Try again in a moment.",
    });
  });
});

describe("answers that arrive after the visitor has moved on", () => {
  it("are dropped: only the latest request of a kind is current", () => {
    const next = latestOnly();
    const first = next();
    expect(first()).toBe(true);
    const second = next();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });

  it("are counted apart for each kind", () => {
    const summaries = latestOnly();
    const events = latestOnly();
    const summary = summaries();
    events();
    expect(summary()).toBe(true);
  });
});
