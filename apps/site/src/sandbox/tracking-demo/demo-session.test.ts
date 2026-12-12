import type { NavigatorSignals } from "@identgineer/tracking";
import { createManualClock, createSeededRandom } from "@identgineer/tracking/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANSWER_DELAY_MS, THROTTLE_RETRY_AFTER_SECONDS } from "../mock-collector/limits.ts";
import { DEMO_ACTIONS, type DemoAction } from "./demo-events.ts";
import { DEMO_SETTINGS, DROPS_SHOWN, PROBES, createDemoSession } from "./demo-session.ts";

const START = Date.UTC(2026, 0, 1, 12, 0, 0);
const CONSENT_KEY = "idg.tracking.consent.v1";
const QUEUE_KEY = "idg.tracking.queue.v1";
const DELIVERED_KEY = "idg.tracking.delivered.v1";
const SESSION_KEY = "idg.tracking.session.v1";

afterEach(() => {
  vi.unstubAllGlobals();
});

const action = (id: string): DemoAction => {
  const found = DEMO_ACTIONS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`no action ${id}`);
  return found;
};

const setup = (initial: NavigatorSignals = {}) => {
  const clock = createManualClock(START);
  const seeded = createSeededRandom(7);
  const hiding = new Set<() => void>();
  let signals = initial;
  const session = createDemoSession({
    clock,
    crypto: seeded.crypto,
    random: seeded.random,
    signals: () => signals,
    hidden: (listener) => {
      hiding.add(listener);
      return () => {
        hiding.delete(listener);
      };
    },
  });
  /** Lets the answers the tracker waits for, which settle over several turns of the microtask queue, settle. */
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  /** Moves the clock and lets what its timers started finish. */
  const advance = async (ms: number): Promise<void> => {
    clock.advance(ms);
    await settle();
  };
  const keys = (): { local: string[]; session: string[] } => {
    const { storage } = session.view();
    return {
      local: storage.local.map((entry) => entry.key),
      session: storage.session.map((entry) => entry.key),
    };
  };
  return {
    clock,
    session,
    advance,
    settle,
    keys,
    hide: () => {
      for (const listener of [...hiding]) listener();
    },
    setSignals: (next: NavigatorSignals) => {
      signals = next;
    },
  };
};

describe("the settings the page states", () => {
  it("are the interval, batch size and caps of the tracker's queue, which the page and its tests name", () => {
    expect(DEMO_SETTINGS).toEqual({
      flushInterval: 3000,
      maxBatchSize: 10,
      maxQueueEvents: 25,
      maxQueueBytes: 12_288,
    });
  });
});

describe("before the visitor has chosen", () => {
  it("records, stores and sends nothing, whatever the page asks, and says why each press did nothing", async () => {
    const { session, advance, keys } = setup();
    expect(session.consent().get()).toEqual({ state: "unknown", decidedAt: null });
    const outcomes = DEMO_ACTIONS.map((candidate) => session.perform(candidate));
    expect(outcomes).toEqual(DEMO_ACTIONS.map(() => ({ kind: "ignored", state: "unknown" })));
    session.flush();
    await advance(60_000);
    const view = session.view();
    expect(keys()).toEqual({ local: [], session: [] });
    expect(view.storage.counts).toEqual({ writes: 0, removals: 0 });
    expect(view.requests).toEqual([]);
    expect(view.waiting).toEqual([]);
    expect(view.drops).toEqual([]);
  });

  it("stores only the record of the choice when the visitor declines, and still records nothing", async () => {
    const { session, advance, keys } = setup();
    expect(session.consent().deny()).toBe(true);
    expect(keys()).toEqual({ local: [CONSENT_KEY], session: [] });
    expect(session.perform(action("plan"))).toEqual({ kind: "ignored", state: "denied" });
    await advance(60_000);
    expect(session.view().requests).toEqual([]);
    expect(keys()).toEqual({ local: [CONSENT_KEY], session: [] });
  });

  it("treats a browser's privacy signal as a denial that a grant cannot undo, and says which signal", () => {
    const { session, keys } = setup({ globalPrivacyControl: true });
    expect(session.consent().get()).toEqual({ state: "denied", reason: "gpc", decidedAt: null });
    expect(session.consent().grant()).toBe(false);
    expect(session.perform(action("plan"))).toEqual({
      kind: "ignored",
      state: "denied",
      reason: "gpc",
    });
    expect(keys()).toEqual({ local: [], session: [] });
  });
});

describe("once the visitor accepts", () => {
  it("holds an event in the stored queue, sends it after the flush interval, and the endpoint holds it", async () => {
    const { session, advance, keys } = setup();
    session.consent().grant();
    expect(session.perform(action("plan"))).toEqual({ kind: "recorded", dropped: [] });
    expect(keys()).toEqual({ local: [CONSENT_KEY, QUEUE_KEY], session: [SESSION_KEY] });
    expect(session.view().waiting).toEqual([
      expect.objectContaining({
        name: "plan_selected",
        at: START,
        path: "/shop/",
        properties: { plan: "pro" },
      }),
    ]);

    await advance(DEMO_SETTINGS.flushInterval - 1);
    expect(session.view().requests).toEqual([]);
    await advance(1);
    const inFlight = session.view();
    expect([inFlight.requests.length, inFlight.inFlight.length, inFlight.waiting.length]).toEqual([
      1, 1, 0,
    ]);
    expect(inFlight.delivered).toEqual([]);

    await advance(ANSWER_DELAY_MS);
    const delivered = session.view();
    expect([delivered.inFlight, delivered.waiting]).toEqual([[], []]);
    expect(delivered.delivered.map((event) => [event.name, event.properties])).toEqual([
      ["plan_selected", { plan: "pro" }],
    ]);
    expect(
      delivered.requests.map((request) => [request.via, request.status, request.eventCount]),
    ).toEqual([["fetch", 202, 1]]);
    // The queue is gone from storage once delivered; the record of what was delivered stays.
    expect(keys().local).toEqual([CONSENT_KEY, DELIVERED_KEY]);
  });

  it("sends at once when the page asks it to, and when the queue reaches the batch size", async () => {
    const { session, advance } = setup();
    session.consent().grant();
    session.perform(action("plan"));
    session.flush();
    expect(session.view().requests).toHaveLength(1);
    await advance(ANSWER_DELAY_MS);
    for (let press = 0; press < DEMO_SETTINGS.maxBatchSize; press += 1)
      session.perform(action("newsletter"));
    expect(session.view().requests.map((request) => request.eventCount)).toEqual([
      1,
      DEMO_SETTINGS.maxBatchSize,
    ]);
  });

  it("sends what it holds by beacon when the page is hidden", () => {
    const { session, hide } = setup();
    session.consent().grant();
    session.perform(action("plan"));
    hide();
    const view = session.view();
    expect(
      view.requests.map((request) => [request.via, request.status, request.eventCount]),
    ).toEqual([["beacon", 202, 1]]);
    expect(view.waiting).toEqual([]);
    expect(view.delivered).toHaveLength(1);
  });

  it("shows what a drop was: an event never declared is not recorded, a property not declared is left off", async () => {
    const { session, advance } = setup();
    session.consent().grant();
    expect(session.perform(action("undeclared"))).toEqual({
      kind: "dropped",
      dropped: [
        {
          code: "undeclared-event",
          message: 'event "gift_card_viewed" is not declared in options.events',
        },
      ],
    });
    expect(session.perform(action("disallowed"))).toEqual({
      kind: "recorded",
      dropped: [
        {
          code: "undeclared-property",
          message: 'event "plan_selected": property "email" is not declared',
        },
      ],
    });
    expect(session.view().drops).toEqual([
      {
        id: 2,
        code: "undeclared-property",
        message: 'event "plan_selected": property "email" is not declared',
      },
      {
        id: 1,
        code: "undeclared-event",
        message: 'event "gift_card_viewed" is not declared in options.events',
      },
    ]);
    session.flush();
    await advance(ANSWER_DELAY_MS);
    // The address never left the tracker: not in its queue, not in what the endpoint holds or was sent.
    const everything = JSON.stringify([session.view()]);
    expect(everything).not.toContain("visitor@example.test");
    expect(session.view().delivered[0]?.properties).toEqual({ plan: "pro" });
  });

  it("lists the latest drops only, the newest first, and numbers them from one", () => {
    const { session } = setup();
    session.consent().grant();
    for (let press = 0; press < DROPS_SHOWN + 5; press += 1) session.perform(action("undeclared"));
    const { drops } = session.view();
    expect(drops).toHaveLength(DROPS_SHOWN);
    expect(drops[0]?.id).toBe(DROPS_SHOWN + 5);
    expect(drops.at(-1)?.id).toBe(6);
  });

  it("holds at most its queue cap while offline, and reports each event it let go of", () => {
    const { session } = setup();
    session.consent().grant();
    session.setNetwork("offline");
    const outcomes = Array.from({ length: DEMO_SETTINGS.maxQueueEvents + 2 }, () =>
      session.perform(action("newsletter")),
    );
    expect(session.view().waiting).toHaveLength(DEMO_SETTINGS.maxQueueEvents);
    expect(outcomes.slice(-2)).toEqual([
      {
        kind: "recorded",
        dropped: [
          {
            code: "queue-overflow",
            message: "1 queued events were dropped to hold the queue's limits",
          },
        ],
      },
      {
        kind: "recorded",
        dropped: [
          {
            code: "queue-overflow",
            message: "1 queued events were dropped to hold the queue's limits",
          },
        ],
      },
    ]);
  });
});

describe("a network that is down", () => {
  it("holds events in the queue without trying, then sends them once, in order, when the network is back", async () => {
    const { session, advance } = setup();
    session.consent().grant();
    session.setNetwork("offline");
    for (const id of ["plan", "newsletter", "checkout"]) {
      session.perform(action(id));
      await advance(1000);
    }
    await advance(3 * DEMO_SETTINGS.flushInterval);
    const offline = session.view();
    expect(offline.requests).toEqual([]);
    expect(offline.waiting.map((event) => event.name)).toEqual([
      "plan_selected",
      "newsletter_joined",
      "checkout_started",
    ]);

    session.setNetwork("online");
    await advance(ANSWER_DELAY_MS);
    await advance(10 * DEMO_SETTINGS.flushInterval);
    const back = session.view();
    expect(back.requests.map((request) => request.eventCount)).toEqual([3]);
    expect(back.delivered.map((event) => event.name)).toEqual([
      "plan_selected",
      "newsletter_joined",
      "checkout_started",
    ]);
    expect([back.waiting, back.inFlight]).toEqual([[], []]);
  });

  it("is a network the collector fails too: a request that was in the air when it went down is answered, and nothing new leaves", async () => {
    const { session, advance } = setup();
    session.consent().grant();
    session.perform(action("plan"));
    await advance(DEMO_SETTINGS.flushInterval);
    session.setNetwork("offline");
    session.perform(action("newsletter"));
    await advance(ANSWER_DELAY_MS);
    await advance(10 * DEMO_SETTINGS.flushInterval);
    const view = session.view();
    expect(view.requests.map((request) => request.eventCount)).toEqual([1]);
    expect(view.waiting.map((event) => event.name)).toEqual(["newsletter_joined"]);
  });
});

describe("a collector that asks to wait", () => {
  it("is not tried again before the wait it asked for, and delivers each event once after it", async () => {
    const { session, advance } = setup();
    session.consent().grant();
    session.setNetwork("throttled");
    session.perform(action("plan"));
    await advance(DEMO_SETTINGS.flushInterval);
    await advance(ANSWER_DELAY_MS);
    const throttled = session.view();
    expect(throttled.requests).toEqual([
      expect.objectContaining({
        status: 429,
        reason: "throttled",
        retryAfterSeconds: THROTTLE_RETRY_AFTER_SECONDS,
      }),
    ]);
    expect(throttled.waiting).toHaveLength(1);
    expect(throttled.drops).toEqual([]);

    // The visitor lifts the throttle at once, and the tracker still waits as it was told.
    session.setNetwork("online");
    await advance(THROTTLE_RETRY_AFTER_SECONDS * 1000 - 1);
    expect(session.view().requests).toHaveLength(1);
    await advance(1);
    expect(session.view().requests.map((request) => request.status)).toEqual([429, 202]);
    await advance(ANSWER_DELAY_MS);
    await advance(60_000);
    const after = session.view();
    expect(after.requests).toHaveLength(2);
    expect(after.delivered).toHaveLength(1);
    expect(after.waiting).toEqual([]);
  });
});

describe("withdrawing consent", () => {
  it("clears the queue and everything the tracker stored, and nothing waiting is ever sent", async () => {
    const { session, advance, keys } = setup();
    session.consent().grant();
    session.perform(action("plan"));
    session.perform(action("newsletter"));
    expect(session.view().waiting).toHaveLength(2);
    expect(session.consent().reset()).toBe(true);
    expect(keys()).toEqual({ local: [], session: [] });
    expect(session.view().waiting).toEqual([]);
    await advance(10 * DEMO_SETTINGS.flushInterval);
    expect(session.view().requests).toEqual([]);
    expect(session.consent().get()).toEqual({ state: "unknown", decidedAt: null });
    expect(session.perform(action("plan"))).toEqual({ kind: "ignored", state: "unknown" });
  });

  it("clears the queue when the visitor declines after accepting, keeping only the record of that choice", async () => {
    const { session, advance, keys } = setup();
    session.consent().grant();
    session.perform(action("plan"));
    session.consent().deny();
    expect(keys()).toEqual({ local: [CONSENT_KEY], session: [] });
    await advance(10 * DEMO_SETTINGS.flushInterval);
    expect(session.view().requests).toEqual([]);
  });

  it("leaves what the endpoint already holds, which is not the tracker's to erase", async () => {
    const { session, advance } = setup();
    session.consent().grant();
    session.perform(action("plan"));
    session.flush();
    await advance(ANSWER_DELAY_MS);
    session.perform(action("newsletter"));
    session.consent().reset();
    const view = session.view();
    expect(view.delivered.map((event) => event.name)).toEqual(["plan_selected"]);
    expect(view.waiting).toEqual([]);
  });
});

describe("starting again", () => {
  it("gives a new tracker, empty storage, no request, no drop and the network up, and the old tracker does nothing more", async () => {
    const { session, advance, keys } = setup();
    const before = session.consent();
    before.grant();
    session.perform(action("plan"));
    session.perform(action("undeclared"));
    session.setNetwork("offline");
    session.restart();
    expect(session.consent()).not.toBe(before);
    expect(session.consent().get()).toEqual({ state: "unknown", decidedAt: null });
    expect(keys()).toEqual({ local: [], session: [] });
    const view = session.view();
    expect([view.requests, view.drops, view.waiting, view.network, view.storage.counts]).toEqual([
      [],
      [],
      [],
      "online",
      { writes: 0, removals: 0 },
    ]);
    await advance(10 * DEMO_SETTINGS.flushInterval);
    expect(session.view().requests).toEqual([]);
    expect(before.grant()).toBe(false);
    expect(keys()).toEqual({ local: [], session: [] });
  });

  it("works again from the first choice", async () => {
    const { session, advance } = setup();
    session.consent().grant();
    session.restart();
    session.consent().grant();
    session.perform(action("plan"));
    session.flush();
    await advance(ANSWER_DELAY_MS);
    expect(session.view().delivered).toHaveLength(1);
  });
});

describe("what the demo tells its listeners", () => {
  it("is told of a choice, an event, a drop, a request, a network change and a restart, and not after it stops listening", async () => {
    const { session, advance } = setup();
    const seen: string[] = [];
    const stop = session.subscribe(() => {
      const view = session.view();
      seen.push(
        `${view.consent.state}/${String(view.waiting.length)}/${String(view.requests.length)}/${String(view.drops.length)}/${view.network}`,
      );
    });
    session.consent().grant();
    session.perform(action("plan"));
    session.perform(action("undeclared"));
    session.flush();
    await advance(ANSWER_DELAY_MS);
    session.setNetwork("offline");
    session.restart();
    stop();
    const heard = seen.length;
    session.consent().grant();
    expect(seen).toContain("granted/0/0/0/online");
    expect(seen).toContain("granted/1/0/0/online");
    expect(seen).toContain("granted/1/0/1/online");
    expect(seen).toContain("granted/0/1/1/online");
    expect(seen).toContain("granted/0/1/1/offline");
    expect(seen.at(-1)).toBe("unknown/0/0/0/online");
    expect(seen).toHaveLength(heard);
  });

  it("goes on when one of its listeners throws", () => {
    const { session } = setup();
    const seen: number[] = [];
    session.subscribe(() => {
      throw new Error("a listener's own fault");
    });
    session.subscribe(() => seen.push(1));
    expect(() => session.consent().grant()).not.toThrow();
    expect(seen.length).toBeGreaterThan(0);
  });
});

describe("what the demo's tracker leaves alone", () => {
  /** Every way a tracker could reach outside what it was given, each of which throws if it is used. */
  const guardTheGlobals = () => {
    const touched: string[] = [];
    const trap = (name: string) => () => {
      touched.push(name);
      throw new Error(`${name} was used`);
    };
    const storage = {
      getItem: trap("localStorage.getItem"),
      setItem: trap("localStorage.setItem"),
      removeItem: trap("localStorage.removeItem"),
      clear: trap("localStorage.clear"),
    };
    vi.stubGlobal("fetch", trap("fetch"));
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("BroadcastChannel", trap("BroadcastChannel"));
    vi.stubGlobal("navigator", {
      sendBeacon: trap("sendBeacon"),
      locks: { request: trap("locks") },
    });
    vi.stubGlobal("document", {
      get cookie(): string {
        touched.push("document.cookie read");
        throw new Error("cookies were read");
      },
      set cookie(_: string) {
        touched.push("document.cookie written");
        throw new Error("a cookie was written");
      },
    });
    return touched;
  };

  it("never uses the page's fetch, beacon, storage, channel, locks or cookies, through a whole visit", async () => {
    const touched = guardTheGlobals();
    const { session, advance, hide } = setup();
    session.consent().grant();
    for (const candidate of DEMO_ACTIONS) session.perform(candidate);
    session.flush();
    await advance(ANSWER_DELAY_MS);
    session.setNetwork("throttled");
    session.perform(action("plan"));
    await advance(DEMO_SETTINGS.flushInterval + ANSWER_DELAY_MS);
    session.setNetwork("offline");
    session.perform(action("plan"));
    hide();
    session.setNetwork("online");
    await advance(60_000);
    session.consent().reset();
    session.restart();
    session.dispose();
    expect(touched).toEqual([]);
  });

  it("gives each session a tracker, a consent and storage of its own, as the page's own tracker never shares them", () => {
    const { session } = setup();
    session.consent().grant();
    const again = createDemoSession({
      clock: createManualClock(START),
      signals: () => ({}),
      hidden: () => () => undefined,
    });
    expect(again.consent().get().state).toBe("unknown");
    expect(again.consent()).not.toBe(session.consent());
  });
});

describe("the stored queue the page shows", () => {
  it("is read from the key the real tracker writes to, so a change of that key fails here", () => {
    const { session, keys } = setup();
    session.consent().grant();
    session.perform(action("plan"));
    expect(keys().local).toContain(QUEUE_KEY);
    expect(session.view().waiting).toHaveLength(1);
  });
});

describe("calling the endpoint by hand", () => {
  it("lists three calls that a tracker would never make, each with the status the real endpoint answers", async () => {
    expect(PROBES.map(({ id }) => id)).toEqual(["malformed", "too-large", "wrong-key"]);
    const { session, advance } = setup();
    for (const probe of PROBES) {
      void session.probe(probe.id);
      await advance(ANSWER_DELAY_MS);
    }
    expect(
      session.view().requests.map(({ id, via, status, reason, eventCount }) => ({
        id,
        via,
        status,
        reason,
        eventCount,
      })),
    ).toEqual([
      { id: 1, via: "fetch", status: 400, reason: "body: is not JSON", eventCount: 0 },
      {
        id: 2,
        via: "fetch",
        status: 413,
        reason: "body: over the cap of 65536 bytes",
        eventCount: 0,
      },
      { id: 3, via: "fetch", status: 404, reason: "write key: unknown", eventCount: 0 },
    ]);
  });

  it("works whatever the visitor has chosen, since it is not the tracker, and stores and holds nothing", async () => {
    const { session, advance, keys } = setup();
    for (const probe of PROBES) {
      void session.probe(probe.id);
      await advance(ANSWER_DELAY_MS);
    }
    expect(keys()).toEqual({ local: [], session: [] });
    expect(session.view().delivered).toEqual([]);
    expect(session.view().drops).toEqual([]);
  });

  it("is a call that fails like any other while the network is down, and says so without throwing", async () => {
    const { session, advance } = setup();
    session.setNetwork("offline");
    await expect(session.probe("malformed")).resolves.toEqual({ kind: "failed" });
    await advance(ANSWER_DELAY_MS);
    expect(session.view().requests).toEqual([]);
  });

  it("says what the endpoint answered, and why, once it has answered, and not before", async () => {
    const { session, advance } = setup();
    const answers = PROBES.map((probe) => session.probe(probe.id));
    let settled = 0;
    for (const answer of answers) void answer.then(() => (settled += 1));
    await advance(ANSWER_DELAY_MS - 1);
    expect(settled).toBe(0);
    await advance(1);
    expect(await Promise.all(answers)).toEqual([
      { kind: "answered", status: 400, reason: "body: is not JSON" },
      { kind: "answered", status: 413, reason: "body: over the cap of 65536 bytes" },
      { kind: "answered", status: 404, reason: "write key: unknown" },
    ]);
  });

  it("says each answer for its own call when two are in the air, as the list of requests does", async () => {
    const { session, advance } = setup();
    const first = session.probe("wrong-key");
    const second = session.probe("malformed");
    await advance(ANSWER_DELAY_MS);
    expect(await first).toMatchObject({ status: 404, reason: "write key: unknown" });
    expect(await second).toMatchObject({ status: 400, reason: "body: is not JSON" });
  });

  it("is a failed call when the demo starts again before the endpoint answers", async () => {
    const { session, advance } = setup();
    const answer = session.probe("malformed");
    session.restart();
    await advance(ANSWER_DELAY_MS);
    expect(await answer).toEqual({ kind: "failed" });
  });

  it("is a call that the dashboard source's address does not change: the demo's own base address, an answer of its own", async () => {
    const { session } = setup();
    expect(session.dashboard.baseUrl).toBe("https://cms.demo.invalid");
    const response = await session.dashboard.fetch("https://cms.demo.invalid/api/properties", {
      method: "GET",
    });
    expect(response.status).toBe(200);
  });
});
