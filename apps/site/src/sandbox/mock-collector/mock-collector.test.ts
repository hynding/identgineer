import type { FetchInit } from "@identgineer/tracking";
import { createCmsDashboardSource } from "@identgineer/tracking/dashboard";
import { createManualClock } from "@identgineer/tracking/testing";
import { describe, expect, it } from "vitest";
import {
  ANSWER_DELAY_MS,
  COLLECTOR_ENDPOINT,
  DEMO_PROPERTY,
  DEMO_WRITE_KEY,
  MAX_HELD_EVENTS,
  MAX_LOGGED_EVENTS_PER_REQUEST,
  MAX_LOGGED_REQUESTS,
  MAX_SEEN_EVENT_IDS,
  THROTTLE_RETRY_AFTER_SECONDS,
} from "./limits.ts";
import { createMockCollector } from "./mock-collector.ts";
import type { IngestPolicy } from "./normalise.ts";
import { START, beaconBatchText, eventOf, fetchBatchText, idOf } from "./test-support.ts";

const POLICY: IngestPolicy = {
  allowedEvents: new Map([
    ["plan_selected", new Set(["plan"])],
    ["newsletter_joined", new Set<string>()],
  ]),
};

const setup = () => {
  const clock = createManualClock(START);
  const collector = createMockCollector({ clock, policy: POLICY });
  const send = (
    body: string,
    overrides: Partial<FetchInit> & { readonly headers?: Record<string, string> } = {},
  ) =>
    collector.fetch(COLLECTOR_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Idg-Write-Key": DEMO_WRITE_KEY },
      body,
      credentials: "omit",
      mode: "cors",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      ...overrides,
    });
  return { clock, collector, send };
};

/** Whether a promise has settled by now, which the microtask queue has run for. */
const settled = async (promise: Promise<unknown>): Promise<boolean> => {
  let done = false;
  promise.then(
    () => (done = true),
    () => (done = true),
  );
  await Promise.resolve();
  await Promise.resolve();
  return done;
};

describe("the mock collector, online", () => {
  it("accepts a batch with a 202 and holds its events at once, but answers only after its delay", async () => {
    const { clock, collector, send } = setup();
    const answer = send(fetchBatchText([eventOf(1)]));
    expect(collector.events().map((event) => event.id)).toEqual([idOf(1)]);
    clock.advance(ANSWER_DELAY_MS - 1);
    expect(await settled(answer)).toBe(false);
    clock.advance(1);
    const response = await answer;
    expect([response.status, response.headers.get("Retry-After")]).toEqual([202, null]);
  });

  it("holds the rows the real endpoint would, and the log says what arrived and what was kept", async () => {
    const { clock, collector, send } = setup();
    const answer = send(
      fetchBatchText([
        eventOf(1, { user: "visitor_1" }),
        eventOf(2, { name: "gift_card_viewed" }),
        eventOf(3, { properties: { plan: "pro", email: "x@y.test" } }),
      ]),
    );
    clock.advance(ANSWER_DELAY_MS);
    await answer;
    expect(collector.events()).toEqual([
      {
        id: idOf(1),
        name: "plan_selected",
        occurredAt: START + 1000,
        sessionId: "session000000000000001",
        path: "/shop/",
        properties: { plan: "pro" },
        serial: 1,
        receivedAt: START,
      },
      {
        id: idOf(3),
        name: "plan_selected",
        occurredAt: START + 3000,
        sessionId: "session000000000000001",
        path: "/shop/",
        properties: { plan: "pro" },
        serial: 2,
        receivedAt: START,
      },
    ]);
    expect(collector.requests()).toEqual([
      {
        id: 1,
        via: "fetch",
        receivedAt: START,
        status: 202,
        eventCount: 3,
        stored: 2,
        repeated: 0,
        skipped: 1,
        events: [
          { name: "plan_selected", at: START + 1000, path: "/shop/", properties: { plan: "pro" } },
          {
            name: "gift_card_viewed",
            at: START + 2000,
            path: "/shop/",
            properties: { plan: "pro" },
          },
          {
            name: "plan_selected",
            at: START + 3000,
            path: "/shop/",
            properties: { plan: "pro", email: "x@y.test" },
          },
        ],
      },
    ]);
  });

  it("holds an event once when its batch is sent again, as when its answer was lost", async () => {
    const { clock, collector, send } = setup();
    const body = fetchBatchText([eventOf(1), eventOf(2)]);
    void send(body);
    const again = send(body);
    clock.advance(ANSWER_DELAY_MS);
    await again;
    expect(collector.events()).toHaveLength(2);
    expect(collector.requests().map((request) => [request.stored, request.repeated])).toEqual([
      [2, 0],
      [0, 2],
    ]);
  });

  it("lists the events of a request as in flight from its receipt to its answer", async () => {
    const { clock, collector, send } = setup();
    expect([...collector.inFlight()]).toEqual([]);
    const answer = send(fetchBatchText([eventOf(1), eventOf(2)]));
    expect([...collector.inFlight()].sort()).toEqual([idOf(1), idOf(2)]);
    clock.advance(ANSWER_DELAY_MS);
    await answer;
    expect([...collector.inFlight()]).toEqual([]);
  });

  it("stops listing a request as in flight when the tracker gives up on it, and rejects as fetch does", async () => {
    const { collector, send } = setup();
    const controller = new AbortController();
    const answer = send(fetchBatchText([eventOf(1)]), { signal: controller.signal });
    expect(collector.inFlight().size).toBe(1);
    controller.abort();
    await expect(answer).rejects.toMatchObject({ name: "AbortError" });
    expect(collector.inFlight().size).toBe(0);
    // The collector had the batch: the abort came after, as on a real network.
    expect(collector.events()).toHaveLength(1);
  });

  it("rejects at once, without holding anything, a request whose signal had already aborted", async () => {
    const { collector, send } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      send(fetchBatchText([eventOf(1)]), { signal: controller.signal }),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
    expect([collector.events().length, collector.requests().length]).toEqual([0, 0]);
  });

  it("answers a malformed batch with a 400 and logs the reason, with no event of it held", async () => {
    const { clock, collector, send } = setup();
    const answer = send("{not json");
    clock.advance(ANSWER_DELAY_MS);
    expect((await answer).status).toBe(400);
    expect(collector.requests()).toEqual([
      {
        id: 1,
        via: "fetch",
        receivedAt: START,
        status: 400,
        reason: "body: is not JSON",
        eventCount: 0,
        stored: 0,
        repeated: 0,
        skipped: 0,
        events: [],
      },
    ]);
    expect(collector.events()).toEqual([]);
  });

  it.each([
    ["a body over the cap", "x".repeat(70_000), {}, 413],
    [
      "a form's media type",
      fetchBatchText([eventOf(1)]),
      {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Idg-Write-Key": DEMO_WRITE_KEY,
        },
      },
      415,
    ],
    [
      "a key it does not know",
      fetchBatchText([eventOf(1)]),
      {
        headers: {
          "Content-Type": "application/json",
          "X-Idg-Write-Key": "unknown_key_0123456789",
        },
      },
      404,
    ],
    ["no header at all", fetchBatchText([eventOf(1)]), { headers: {} }, 415],
  ])("answers %s as the endpoint would, with %i", async (_what, body, overrides, status) => {
    const { clock, collector, send } = setup();
    const answer = send(body, overrides);
    clock.advance(ANSWER_DELAY_MS);
    expect((await answer).status).toBe(status);
    expect(collector.events()).toEqual([]);
    expect(collector.requests()[0]?.status).toBe(status);
  });

  it("reads a request an untrusted peer could send: no init, headers as a Headers object or a list, a body that is not text", async () => {
    const { clock, collector } = setup();
    const answers = [
      collector.fetch(COLLECTOR_ENDPOINT, undefined as never),
      collector.fetch(COLLECTOR_ENDPOINT, { body: 5, headers: null } as never),
      collector.fetch(COLLECTOR_ENDPOINT, {
        headers: new Headers({
          "Content-Type": "application/json",
          "X-Idg-Write-Key": DEMO_WRITE_KEY,
        }),
        body: fetchBatchText([eventOf(1)]),
      } as never),
      collector.fetch(COLLECTOR_ENDPOINT, {
        headers: [
          ["content-type", "application/json"],
          ["x-idg-write-key", DEMO_WRITE_KEY],
        ],
        body: new Blob([fetchBatchText([eventOf(2)])]),
      } as never),
    ];
    clock.advance(ANSWER_DELAY_MS);
    expect((await Promise.all(answers)).map((response) => response.status)).toEqual([
      415, 415, 202, 400,
    ]);
  });

  it("fails as a refused connection for any address but its own endpoint, and logs nothing", async () => {
    const { collector, send } = setup();
    for (const address of [
      "https://elsewhere.example/api/ingest/events",
      `${COLLECTOR_ENDPOINT}?x=1`,
      "nonsense",
      "",
    ]) {
      await expect(collector.fetch(address, {} as never)).rejects.toThrow(TypeError);
    }
    expect(collector.requests()).toEqual([]);
    expect(send).toBeTypeOf("function");
  });
});

describe("the mock collector, offline", () => {
  it("fails every request as a network that is down does, at once, and holds and logs nothing", async () => {
    const { collector, send } = setup();
    collector.setMode("offline");
    await expect(send(fetchBatchText([eventOf(1)]))).rejects.toThrow(
      new TypeError("Failed to fetch"),
    );
    expect(collector.sendBeacon(COLLECTOR_ENDPOINT, beaconBatchText([eventOf(1)]))).toBe(false);
    expect([
      collector.events().length,
      collector.requests().length,
      collector.inFlight().size,
    ]).toEqual([0, 0, 0]);
  });

  it("answers what is already in flight when the network goes down, as one that had left would be", async () => {
    const { clock, collector, send } = setup();
    const answer = send(fetchBatchText([eventOf(1)]));
    collector.setMode("offline");
    clock.advance(ANSWER_DELAY_MS);
    expect((await answer).status).toBe(202);
  });

  it("takes requests again once the mode is online", async () => {
    const { clock, collector, send } = setup();
    collector.setMode("offline");
    collector.setMode("online");
    const answer = send(fetchBatchText([eventOf(1)]));
    clock.advance(ANSWER_DELAY_MS);
    expect((await answer).status).toBe(202);
  });
});

describe("the mock collector, throttled", () => {
  it("answers a valid batch with a 429 that says how long to wait, and keeps none of it", async () => {
    const { clock, collector, send } = setup();
    collector.setMode("throttled");
    const answer = send(fetchBatchText([eventOf(1)]));
    expect([...collector.inFlight()]).toEqual([idOf(1)]);
    clock.advance(ANSWER_DELAY_MS);
    const response = await answer;
    expect([response.status, response.headers.get("Retry-After")]).toEqual([
      429,
      String(THROTTLE_RETRY_AFTER_SECONDS),
    ]);
    expect(collector.events()).toEqual([]);
    expect(collector.requests()).toEqual([
      {
        id: 1,
        via: "fetch",
        receivedAt: START,
        status: 429,
        reason: "throttled",
        retryAfterSeconds: THROTTLE_RETRY_AFTER_SECONDS,
        eventCount: 1,
        stored: 0,
        repeated: 0,
        skipped: 0,
        events: [
          { name: "plan_selected", at: START + 1000, path: "/shop/", properties: { plan: "pro" } },
        ],
      },
    ]);
    expect(collector.inFlight().size).toBe(0);
  });

  it("refuses a bad batch as it would be refused unthrottled: the throttle is the last thing judged", async () => {
    const { clock, collector, send } = setup();
    collector.setMode("throttled");
    const answer = send("{");
    clock.advance(ANSWER_DELAY_MS);
    expect((await answer).status).toBe(400);
  });

  it("takes a beacon and drops its events, as the browser said it queued what the endpoint then throttled", () => {
    const { collector } = setup();
    collector.setMode("throttled");
    expect(collector.sendBeacon(COLLECTOR_ENDPOINT, beaconBatchText([eventOf(1)]))).toBe(true);
    expect(collector.events()).toEqual([]);
    expect(collector.requests()[0]).toMatchObject({ via: "beacon", status: 429, stored: 0 });
  });
});

describe("the mock collector's beacon", () => {
  it("takes a beacon at once, logs it, and holds its events", () => {
    const { collector } = setup();
    expect(collector.sendBeacon(COLLECTOR_ENDPOINT, beaconBatchText([eventOf(1)]))).toBe(true);
    expect(collector.requests()).toEqual([
      {
        id: 1,
        via: "beacon",
        receivedAt: START,
        status: 202,
        eventCount: 1,
        stored: 1,
        repeated: 0,
        skipped: 0,
        events: [
          { name: "plan_selected", at: START + 1000, path: "/shop/", properties: { plan: "pro" } },
        ],
      },
    ]);
    expect(collector.events()).toHaveLength(1);
  });

  it("says the browser took a beacon the endpoint refused, which is all a beacon ever learns", () => {
    const { collector } = setup();
    expect(collector.sendBeacon(COLLECTOR_ENDPOINT, "garbage")).toBe(true);
    expect(collector.requests()[0]).toMatchObject({ status: 400, reason: "body: is not JSON" });
    expect(
      collector.sendBeacon(
        COLLECTOR_ENDPOINT,
        beaconBatchText([eventOf(1)], "unknown_key_0123456789"),
      ),
    ).toBe(true);
    expect(collector.requests()[1]).toMatchObject({ status: 404 });
  });

  it("refuses an address that is not its endpoint, and data that is not text, as a browser does", () => {
    const { collector } = setup();
    expect(collector.sendBeacon("https://elsewhere.example/", beaconBatchText([eventOf(1)]))).toBe(
      false,
    );
    expect(collector.sendBeacon(COLLECTOR_ENDPOINT, 5 as never)).toBe(false);
    expect(collector.requests()).toEqual([]);
  });
});

describe("the mock collector's limits", () => {
  it("holds at most its cap of events, the oldest dropped", async () => {
    const { clock, collector, send } = setup();
    const answers = Array.from({ length: MAX_HELD_EVENTS + 5 }, (_, index) =>
      send(fetchBatchText([eventOf(index + 1)])),
    );
    clock.advance(ANSWER_DELAY_MS);
    await Promise.all(answers);
    expect(collector.events()).toHaveLength(MAX_HELD_EVENTS);
    expect(collector.events()[0]?.id).toBe(idOf(6));
    expect(collector.limits).toEqual({
      heldEvents: MAX_HELD_EVENTS,
      loggedRequests: MAX_LOGGED_REQUESTS,
      seenEventIds: MAX_SEEN_EVENT_IDS,
    });
  });

  it("does not hold an event again that it let go of, when it is sent again", async () => {
    const { clock, collector, send } = setup();
    const answers = Array.from({ length: MAX_HELD_EVENTS + 5 }, (_, index) =>
      send(fetchBatchText([eventOf(index + 1)])),
    );
    clock.advance(ANSWER_DELAY_MS);
    await Promise.all(answers);
    const again = send(fetchBatchText([eventOf(1)]));
    clock.advance(ANSWER_DELAY_MS);
    expect((await again).status).toBe(202);
    expect(collector.events()).toHaveLength(MAX_HELD_EVENTS);
    expect(collector.events()[0]?.id).toBe(idOf(6));
    expect(collector.events().some((event) => event.id === idOf(1))).toBe(false);
  });

  it("lists at most its cap of requests, the newest, numbered as they came", async () => {
    const { clock, collector, send } = setup();
    const answers = Array.from({ length: MAX_LOGGED_REQUESTS + 3 }, () => send("{"));
    clock.advance(ANSWER_DELAY_MS);
    await Promise.all(answers);
    const ids = collector.requests().map((request) => request.id);
    expect(ids).toHaveLength(MAX_LOGGED_REQUESTS);
    expect(ids[0]).toBe(4);
    expect(ids.at(-1)).toBe(MAX_LOGGED_REQUESTS + 3);
  });

  it("lists in full only the first events of a large batch, and counts all of them", async () => {
    const { clock, collector, send } = setup();
    const events = Array.from({ length: MAX_LOGGED_EVENTS_PER_REQUEST + 30 }, (_, index) =>
      eventOf(index + 1),
    );
    const answer = send(fetchBatchText(events));
    clock.advance(ANSWER_DELAY_MS);
    await answer;
    const [request] = collector.requests();
    expect(request?.eventCount).toBe(MAX_LOGGED_EVENTS_PER_REQUEST + 30);
    expect(request?.events).toHaveLength(MAX_LOGGED_EVENTS_PER_REQUEST);
    expect(request?.events[0]?.at).toBe(START + 1000);
  });
});

describe("starting the mock collector again", () => {
  it("forgets every event and request, goes online and tells its listeners", async () => {
    const { clock, collector, send } = setup();
    const answer = send(fetchBatchText([eventOf(1)]));
    clock.advance(ANSWER_DELAY_MS);
    await answer;
    collector.setMode("throttled");
    let notices = 0;
    collector.subscribe(() => {
      notices += 1;
    });
    collector.reset();
    expect([collector.events(), collector.requests(), collector.mode()]).toEqual([
      [],
      [],
      "online",
    ]);
    expect(notices).toBeGreaterThan(0);
  });

  it("fails what was in flight as a network failure, so an answer is never for another run", async () => {
    const { clock, collector, send } = setup();
    const answer = send(fetchBatchText([eventOf(1)]));
    collector.reset();
    clock.advance(ANSWER_DELAY_MS);
    await expect(answer).rejects.toThrow(new TypeError("Failed to fetch"));
    expect(collector.inFlight().size).toBe(0);
    expect(collector.requests()).toEqual([]);
  });

  it("numbers its requests from one again", async () => {
    const { clock, collector, send } = setup();
    const before = send("{");
    collector.reset();
    const answer = send("{");
    clock.advance(ANSWER_DELAY_MS);
    await answer;
    await expect(before).rejects.toThrow(TypeError);
    expect(collector.requests().map((request) => request.id)).toEqual([1]);
  });
});

describe("what the mock collector tells its listeners", () => {
  it("is told at each receipt, each answer, each change of mode and each start again, and survives a listener that throws", async () => {
    const { clock, collector, send } = setup();
    const heard: string[] = [];
    collector.subscribe(() => {
      throw new Error("a listener's own fault");
    });
    const stop = collector.subscribe(() =>
      heard.push(
        `${String(collector.requests().length)}:${String(collector.inFlight().size)}:${collector.mode()}`,
      ),
    );
    const answer = send(fetchBatchText([eventOf(1)]));
    clock.advance(ANSWER_DELAY_MS);
    await answer;
    collector.setMode("offline");
    collector.setMode("offline");
    collector.reset();
    stop();
    collector.setMode("throttled");
    expect(heard).toEqual(["1:1:online", "1:0:online", "1:0:offline", "0:0:online"]);
  });
});

describe("the dashboard of the mock collector", () => {
  it("reads what the collector holds, through the real source, and nothing else", async () => {
    const { clock, collector, send } = setup();
    const source = createCmsDashboardSource({
      baseUrl: collector.dashboard.baseUrl,
      fetch: collector.dashboard.fetch,
    });
    expect(
      (await source.listEvents(DEMO_PROPERTY.documentId, { page: 1, pageSize: 5 })).total,
    ).toBe(0);
    const answer = send(fetchBatchText([eventOf(1), eventOf(2, { name: "newsletter_joined" })]));
    clock.advance(ANSWER_DELAY_MS);
    await answer;
    const page = await source.listEvents(DEMO_PROPERTY.documentId, { page: 1, pageSize: 5 });
    expect(page.events.map((event) => event.name)).toEqual(["newsletter_joined", "plan_selected"]);
    collector.reset();
    expect(
      (await source.listEvents(DEMO_PROPERTY.documentId, { page: 1, pageSize: 5 })).total,
    ).toBe(0);
  });

  it("is not made unreachable by the network mode, which is the collector's and not the CMS's", async () => {
    const { collector } = setup();
    collector.setMode("offline");
    const source = createCmsDashboardSource({
      baseUrl: collector.dashboard.baseUrl,
      fetch: collector.dashboard.fetch,
    });
    expect(await source.listProperties()).toHaveLength(1);
  });
});
