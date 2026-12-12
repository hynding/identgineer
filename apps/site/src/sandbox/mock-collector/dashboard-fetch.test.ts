import { createCmsDashboardSource, type CmsStatSummary } from "@identgineer/tracking/dashboard";
import { describe, expect, it } from "vitest";
import { createDashboardFetch } from "./dashboard-fetch.ts";
import type { HeldEvent } from "./held-events.ts";
import { DASHBOARD_BASE_URL, DEMO_PROPERTY } from "./limits.ts";
import { START, rowOf } from "./test-support.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Twelve minutes into the hour, so a bucket's edge is not at hand. */
const NOW = Date.UTC(2026, 0, 15, 14, 12, 0);

const held = (rows: readonly ReturnType<typeof rowOf>[]): readonly HeldEvent[] =>
  rows.map((row, index) => ({ ...row, serial: index + 1, receivedAt: NOW }));

const setup = (rows: readonly HeldEvent[] = []) => {
  let current = rows;
  const fetch = createDashboardFetch({ events: () => current, now: () => NOW });
  const source = createCmsDashboardSource({ baseUrl: DASHBOARD_BASE_URL, fetch });
  return {
    fetch,
    source,
    hold: (next: readonly HeldEvent[]) => {
      current = next;
    },
  };
};

const get = async (fetch: ReturnType<typeof setup>["fetch"], path: string) => {
  const response = await fetch(`${DASHBOARD_BASE_URL}${path}`, { method: "GET" });
  return {
    status: response.status,
    type: response.headers.get("Content-Type"),
    body: (await response.json()) as unknown,
  };
};

describe("the dashboard source, answered by the mock", () => {
  describe("the properties", () => {
    it("lists the one property, as the real source reads it", async () => {
      expect(await setup().source.listProperties()).toEqual([
        {
          id: DEMO_PROPERTY.documentId,
          name: DEMO_PROPERTY.name,
          origin: `https://${DEMO_PROPERTY.domain}`,
        },
      ]);
    });

    it("answers the property's own id and no other, alike for one that is missing", async () => {
      const { fetch } = setup();
      expect(
        await get(fetch, `/api/properties/${DEMO_PROPERTY.documentId}?fields[0]=name`),
      ).toEqual({
        status: 200,
        type: "application/json",
        body: { data: { documentId: DEMO_PROPERTY.documentId, name: DEMO_PROPERTY.name } },
      });
      for (const id of ["someone-elses", "__proto__", "constructor", "%00", "a".repeat(500)]) {
        expect((await get(fetch, `/api/properties/${id}?fields[0]=name`)).status).toBe(404);
      }
    });
  });

  describe("the events", () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((serial) =>
      rowOf(serial, { name: serial % 2 === 0 ? "newsletter_joined" : "plan_selected" }),
    );

    it("lists newest first, a page at a time, with the total", async () => {
      const { source } = setup(held(rows));
      const first = await source.listEvents(DEMO_PROPERTY.documentId, { page: 1, pageSize: 3 });
      expect(first.total).toBe(7);
      expect(first.events.map((event) => event.id)).toEqual(["event-7", "event-6", "event-5"]);
      const last = await source.listEvents(DEMO_PROPERTY.documentId, { page: 3, pageSize: 3 });
      expect(last.events.map((event) => event.id)).toEqual(["event-1"]);
    });

    it("gives each event as the content API does: time as ISO text, the path and its properties", async () => {
      const { source } = setup(
        held([rowOf(1, { path: "/pricing/", properties: { plan: "pro" } })]),
      );
      const page = await source.listEvents(DEMO_PROPERTY.documentId, { page: 1, pageSize: 25 });
      expect(page.events).toEqual([
        {
          id: "event-1",
          name: "plan_selected",
          occurredAt: new Date(START + 1000).toISOString(),
          path: "/pricing/",
          properties: { plan: "pro" },
        },
      ]);
    });

    it("sorts by time or name in either direction, ties broken by the order they arrived", async () => {
      const { source } = setup(held(rows));
      const sorted = async (key: "time" | "name", direction: "ascending" | "descending") =>
        (
          await source.listEvents(DEMO_PROPERTY.documentId, {
            page: 1,
            pageSize: 25,
            sort: { key, direction },
          })
        ).events.map((event) => event.id.replace("event-", ""));
      expect(await sorted("time", "ascending")).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
      expect(await sorted("time", "descending")).toEqual(["7", "6", "5", "4", "3", "2", "1"]);
      expect(await sorted("name", "ascending")).toEqual(["2", "4", "6", "1", "3", "5", "7"]);
      expect(await sorted("name", "descending")).toEqual(["7", "5", "3", "1", "6", "4", "2"]);
    });

    it("answers an empty page for a property with none, and a missing property with not-found", async () => {
      const { source } = setup();
      expect(await source.listEvents(DEMO_PROPERTY.documentId, { page: 1, pageSize: 10 })).toEqual({
        events: [],
        total: 0,
      });
      await expect(source.listEvents("not-mine", { page: 1, pageSize: 10 })).rejects.toMatchObject({
        code: "not-found",
      });
    });

    it("leaves out properties an event has none of, and a path it has none of", async () => {
      const { source } = setup(held([rowOf(1, { path: undefined, properties: undefined })]));
      const { events } = await source.listEvents(DEMO_PROPERTY.documentId, {
        page: 1,
        pageSize: 5,
      });
      expect(events[0]).toEqual({
        id: "event-1",
        name: "plan_selected",
        occurredAt: new Date(START + 1000).toISOString(),
      });
    });

    it("lists no event for a property the demo does not have, as the content API's filter does", async () => {
      const { fetch } = setup(held([rowOf(1)]));
      const answer = await get(
        fetch,
        "/api/events?filters[property][documentId][$eq]=other&pagination[page]=1&pagination[pageSize]=5",
      );
      expect(answer.status).toBe(200);
      expect(JSON.stringify(answer.body)).not.toContain("plan_selected");
    });

    describe("a query that no client of the content API would make", () => {
      const events = (query: string) =>
        `/api/events?filters[property][documentId][$eq]=${DEMO_PROPERTY.documentId}&${query}`;
      it.each([
        ["a page of zero", "pagination[page]=0&pagination[pageSize]=5"],
        ["a negative page", "pagination[page]=-1&pagination[pageSize]=5"],
        ["a page that is not a number", "pagination[page]=abc&pagination[pageSize]=5"],
        ["a page in exponent form", "pagination[page]=1e3&pagination[pageSize]=5"],
        [
          "a page past the safe integers",
          "pagination[page]=99999999999999999999&pagination[pageSize]=5",
        ],
        ["a page size of zero", "pagination[page]=1&pagination[pageSize]=0"],
        ["a page size past the cap of 25", "pagination[page]=1&pagination[pageSize]=26"],
        ["no page", "pagination[pageSize]=5"],
        ["a page twice", "pagination[page]=1&pagination[page]=2&pagination[pageSize]=5"],
        [
          "a sort by a field that is not one",
          "sort[0]=__proto__:asc&pagination[page]=1&pagination[pageSize]=5",
        ],
        [
          "a sort in no direction",
          "sort[0]=name:sideways&pagination[page]=1&pagination[pageSize]=5",
        ],
      ])("answers %s with a 400 and an error body of fixed words", async (_what, query) => {
        const { fetch } = setup(held([rowOf(1)]));
        const answer = await get(fetch, events(query));
        expect(answer.status).toBe(400);
        expect(answer.body).toEqual({
          data: null,
          error: { status: 400, name: "ValidationError", message: "Invalid query" },
        });
      });

      it("answers a request for no property's events with a 400", async () => {
        const { fetch } = setup();
        expect(
          (await get(fetch, "/api/events?pagination[page]=1&pagination[pageSize]=5")).status,
        ).toBe(400);
      });
    });
  });

  describe("the summary", () => {
    const summaryOf = (range: "24h" | "7d" | "30d", rows: readonly HeldEvent[]) =>
      setup(rows).source.summary(DEMO_PROPERTY.documentId, range);

    it("is empty for a property with no event, with the series of each range's length", async () => {
      const empty = (length: number) => ({
        value: 0,
        previous: 0,
        series: new Array<number>(length).fill(0),
      });
      expect(await summaryOf("24h", [])).toEqual({
        propertyId: DEMO_PROPERTY.documentId,
        range: "24h",
        visitors: empty(24),
        pageViews: empty(24),
        events: empty(24),
      } satisfies CmsStatSummary);
      expect((await summaryOf("7d", [])).events.series).toHaveLength(7);
      expect((await summaryOf("30d", [])).events.series).toHaveLength(30);
    });

    it("counts events and page views in the bucket of their UTC hour, the last bucket being the hour in progress", async () => {
      const rows = held([
        rowOf(1, { occurredAt: NOW - 5 * 60_000, name: "page_view" }),
        rowOf(2, { occurredAt: NOW - 5 * 60_000 }),
        rowOf(3, { occurredAt: NOW - 1 * HOUR }),
        rowOf(4, { occurredAt: NOW - 23 * HOUR }),
      ]);
      const summary = await summaryOf("24h", rows);
      expect(summary.pageViews.series.at(-1)).toBe(1);
      expect(summary.pageViews.value).toBe(1);
      expect(summary.events.value).toBe(4);
      const series = summary.events.series;
      expect(series.at(-1)).toBe(2);
      expect(series.at(-2)).toBe(1);
      expect(series[0]).toBe(1);
      expect(series.reduce((sum, count) => sum + count, 0)).toBe(4);
    });

    it("starts a bucket on the hour exactly: an event at its first millisecond is in it", async () => {
      const edge = Date.UTC(2026, 0, 15, 14, 0, 0);
      const summary = await summaryOf(
        "24h",
        held([rowOf(1, { occurredAt: edge }), rowOf(2, { occurredAt: edge - 1 })]),
      );
      expect(summary.events.series.slice(-2)).toEqual([1, 1]);
    });

    it("counts a day's events in its UTC day, and an event before the range as the range before", async () => {
      const startOfToday = Date.UTC(2026, 0, 15);
      const summary = await summaryOf(
        "7d",
        held([
          rowOf(1, { occurredAt: startOfToday }),
          rowOf(2, { occurredAt: startOfToday - 1 }),
          rowOf(3, { occurredAt: startOfToday - 6 * DAY }),
          rowOf(4, { occurredAt: startOfToday - 7 * DAY }),
          rowOf(5, { occurredAt: startOfToday - 13 * DAY }),
          rowOf(6, { occurredAt: startOfToday - 14 * DAY }),
        ]),
      );
      expect(summary.events.series).toEqual([1, 0, 0, 0, 0, 1, 1]);
      expect(summary.events.value).toBe(3);
      expect(summary.events.previous).toBe(2);
    });

    it("counts a visitor once however many buckets they were seen in, and ignores an event with no session", async () => {
      const summary = await summaryOf(
        "24h",
        held([
          rowOf(1, { occurredAt: NOW - 2 * HOUR, sessionId: "a" }),
          rowOf(2, { occurredAt: NOW - 1 * HOUR, sessionId: "a" }),
          rowOf(3, { occurredAt: NOW - 1 * HOUR, sessionId: "b" }),
          rowOf(4, { occurredAt: NOW - 1 * HOUR, sessionId: undefined }),
        ]),
      );
      expect(summary.visitors.value).toBe(2);
      expect(summary.visitors.series.slice(-3)).toEqual([1, 2, 0]);
      expect(summary.events.value).toBe(4);
    });

    it("counts the visitors of the range before on their own", async () => {
      const summary = await summaryOf(
        "24h",
        held([
          rowOf(1, { occurredAt: NOW - 30 * HOUR, sessionId: "a" }),
          rowOf(2, { occurredAt: NOW - 30 * HOUR, sessionId: "b" }),
          rowOf(3, { occurredAt: NOW - 2 * HOUR, sessionId: "a" }),
        ]),
      );
      expect(summary.visitors).toMatchObject({ value: 1, previous: 2 });
    });

    it("leaves out an event after the range's end, which the collector would have skipped", async () => {
      const summary = await summaryOf("24h", held([rowOf(1, { occurredAt: NOW + 2 * HOUR })]));
      expect(summary.events.value).toBe(0);
    });

    it("refuses a range that is not one, and a summary of another property", async () => {
      const { fetch } = setup();
      const base = `/api/properties/${DEMO_PROPERTY.documentId}/summary`;
      expect((await get(fetch, `${base}?range=1y`)).status).toBe(400);
      expect((await get(fetch, `${base}?range=__proto__`)).status).toBe(400);
      expect((await get(fetch, base)).status).toBe(400);
      expect((await get(fetch, `/api/properties/other/summary?range=7d`)).status).toBe(404);
    });
  });

  describe("anything else", () => {
    it("answers a route it does not have, and a write, with a 404 and no data", async () => {
      const { fetch } = setup();
      expect(await get(fetch, "/api/users")).toEqual({
        status: 404,
        type: "application/json",
        body: { data: null, error: { status: 404, name: "NotFoundError", message: "Not Found" } },
      });
      const posted = await fetch(`${DASHBOARD_BASE_URL}/api/properties`, {
        method: "POST",
        body: "{}",
      });
      expect(posted.status).toBe(404);
    });

    it("fails as a refused connection for an address on another origin, and never answers it", async () => {
      const { fetch } = setup();
      await expect(
        fetch("https://elsewhere.example/api/properties", { method: "GET" }),
      ).rejects.toThrow(TypeError);
    });

    it("fails as a refused connection for an address that is not one, as a browser's fetch does", async () => {
      const { fetch } = setup();
      await expect(fetch("not a url", { method: "GET" })).rejects.toThrow(TypeError);
    });

    it("reads a call with no options as a GET, as a browser's fetch does", async () => {
      const { fetch } = setup();
      const response = await fetch(`${DASHBOARD_BASE_URL}/api/properties`);
      expect(response.status).toBe(200);
    });
  });
});
