import {
  MAX_TRACKING_BATCH_BYTES,
  createTracker,
  type Clock,
  type ConsentApi,
  type ConsentStatus,
  type DropCode,
  type NavigatorSignals,
  type RandomSource,
  type Tracker,
  type Unsubscribe,
} from "@identgineer/tracking";
import { createNotifier } from "../mock-common/notifier.ts";
import type { HeldEvent } from "../mock-collector/held-events.ts";
import {
  createMockCollector,
  type LoggedRequest,
  type MockCollector,
  type NetworkMode,
} from "../mock-collector/mock-collector.ts";
import { DEMO_EVENTS, DEMO_POLICY, type DemoAction } from "./demo-events.ts";
import { browserHidden, browserSignals, createDemoPage, type DemoPage } from "./demo-page.ts";
import { createDemoStorage, type DemoStorage, type StorageEntry } from "./demo-storage.ts";
import { queuedEvents, type QueuedEvent } from "./queue-view.ts";

/** The tracker's settings in the demo, which the page states. Every other option is the package's default. */
export const DEMO_SETTINGS = Object.freeze({
  /** Milliseconds from the first waiting event to its request. */
  flushInterval: 3000,
  maxBatchSize: 10,
  maxQueueEvents: 25,
  /** Within the demo's storage quota, so a queue that is at its cap can always be stored. */
  maxQueueBytes: 12_288,
});

export type ProbeId = "malformed" | "too-large" | "wrong-key";

/** The calls to the endpoint a visitor can make by hand, which no tracker would. */
export const PROBES: readonly { readonly id: ProbeId; readonly label: string }[] = [
  { id: "malformed", label: "Send text that is not JSON" },
  { id: "too-large", label: "Send a batch over the size limit" },
  { id: "wrong-key", label: "Send a batch with a write key the property does not have" },
];

/** What a call by hand came to: the endpoint's answer and the reason it gave in its list, or a failed call. */
export type ProbeResult =
  | { readonly kind: "answered"; readonly status: number; readonly reason?: string }
  | { readonly kind: "failed" };

/** The drops the page lists: the oldest are forgotten, so a long visit stays small. */
export const DROPS_SHOWN = 20;

export interface DropEntry {
  /** From 1, in the order the tracker reported them. */
  readonly id: number;
  readonly code: DropCode;
  readonly message: string;
}

/** What a press did, as the page tells it. */
export type Outcome =
  /** Consent is not granted, so the tracker did nothing and kept nothing. */
  | {
      readonly kind: "ignored";
      readonly state: ConsentStatus["state"];
      readonly reason?: "gpc" | "dnt";
    }
  /** The event is in the queue; the drops are what was left off it or let go of to make room. */
  | { readonly kind: "recorded"; readonly dropped: readonly { code: DropCode; message: string }[] }
  | { readonly kind: "dropped"; readonly dropped: readonly { code: DropCode; message: string }[] };

/** Everything the page shows, read in one place. */
export interface DemoView {
  readonly consent: ConsentStatus;
  readonly network: NetworkMode;
  readonly storage: {
    readonly local: readonly StorageEntry[];
    readonly session: readonly StorageEntry[];
    /** Writes and removals of both storages together. */
    readonly counts: { readonly writes: number; readonly removals: number };
  };
  /** In the stored queue, not in a request the endpoint has not answered. */
  readonly waiting: readonly QueuedEvent[];
  /** In a request the endpoint has received and not answered. */
  readonly inFlight: readonly QueuedEvent[];
  /** Held by the endpoint and no longer in the queue. */
  readonly delivered: readonly HeldEvent[];
  readonly requests: readonly LoggedRequest[];
  readonly drops: readonly DropEntry[];
  /** The caps the page states. */
  readonly limits: {
    readonly heldEvents: number;
    readonly loggedRequests: number;
    readonly seenEventIds: number;
    readonly shownDrops: number;
  };
}

export interface DemoSession {
  /** The consent object of the tracker of this run, for the consent components. It changes on `restart`. */
  readonly consent: () => ConsentApi;
  readonly perform: (action: DemoAction) => Outcome;
  /** Sends what is waiting now, without waiting for the interval. */
  readonly flush: () => void;
  /**
   * A call to the endpoint that is not the tracker's; its request is in the list of requests. Says
   * what the endpoint answered and why, once it has, or that the call failed. Never throws.
   */
  readonly probe: (id: ProbeId) => Promise<ProbeResult>;
  /** The dashboard source's address and `fetch`, answered from what the endpoint holds. */
  readonly dashboard: MockCollector["dashboard"];
  readonly setNetwork: (mode: NetworkMode) => void;
  readonly view: () => DemoView;
  /** "Start again": a new tracker with empty storage, and a collector that holds nothing. */
  readonly restart: () => void;
  /** Calls the listener after each change; returns the function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispose: () => void;
}

export interface DemoSessionOptions {
  /** Time and timers of the tracker and the collector. The browser's by default. */
  readonly clock?: Clock;
  /** Identifiers of events and sessions, and the jitter of a retry. The browser's by default. */
  readonly crypto?: RandomSource;
  readonly random?: () => number;
  /** What the browser says of the visitor's wishes. The navigator's by default. */
  readonly signals?: () => NavigatorSignals;
  /** The page being hidden. The window's `pagehide` and `visibilitychange` by default. */
  readonly hidden?: (listener: () => void) => Unsubscribe;
}

const browserClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

const probeBody = (id: ProbeId, now: number): string => {
  switch (id) {
    case "malformed":
      return '{"v":1,"events":[';
    case "too-large":
      return "x".repeat(MAX_TRACKING_BATCH_BYTES + 1);
    case "wrong-key":
      return JSON.stringify({
        v: 1,
        sentAt: now,
        transport: "fetch",
        events: [
          {
            id: "probe0000000000000000",
            name: "plan_selected",
            at: now,
            session: "probe0000000000000001",
          },
        ],
      });
  }
};

interface Run {
  readonly tracker: Tracker;
  readonly local: DemoStorage;
  readonly session: DemoStorage;
  readonly page: DemoPage;
  readonly stop: () => void;
}

/**
 * The tracker of the demo, and everything around it that is not the page's: its own storages, page
 * environment, collector and clock. The tracker is given each of them as an option, so it reads the
 * browser's `fetch`, `sendBeacon`, `localStorage`, `sessionStorage` and cross-tab channel never, and
 * the visitor's consent on this site, which lives in that `localStorage`, is neither read nor changed.
 * Only what the browser says of the visitor's privacy wishes, and the hiding of the page, are real.
 */
export const createDemoSession = (options: DemoSessionOptions = {}): DemoSession => {
  const clock = options.clock ?? browserClock;
  const collector = createMockCollector({ clock, policy: DEMO_POLICY });
  const { subscribe, notify } = createNotifier();
  let drops: readonly DropEntry[] = [];
  let dropSerial = 0;
  let captured: { code: DropCode; message: string }[] | undefined;

  const start = (): Run => {
    const local = createDemoStorage();
    const session = createDemoStorage();
    const page = createDemoPage({
      signals: options.signals ?? browserSignals,
      hidden: options.hidden ?? browserHidden(),
    });
    const tracker: Tracker = createTracker({
      endpoint: collector.endpoint,
      writeKey: collector.writeKey,
      events: DEMO_EVENTS,
      ...DEMO_SETTINGS,
      onDrop: (reason) => {
        if (run?.tracker !== tracker) return;
        dropSerial += 1;
        drops = Object.freeze(
          [{ id: dropSerial, code: reason.code, message: reason.message }, ...drops].slice(
            0,
            DROPS_SHOWN,
          ),
        );
        captured?.push({ code: reason.code, message: reason.message });
        notify();
      },
      fetch: collector.fetch,
      sendBeacon: collector.sendBeacon,
      localStorage: local,
      sessionStorage: session,
      clock,
      crypto: options.crypto,
      ...(options.random === undefined ? {} : { random: options.random }),
      page,
      crossTab: null,
    });
    const stops = [
      local.subscribe(notify),
      session.subscribe(notify),
      tracker.consent.onChange(notify),
    ];
    return {
      tracker,
      local,
      session,
      page,
      stop: () => {
        for (const stop of stops) stop();
        tracker.dispose();
      },
    };
  };

  let run: Run | undefined;
  const stopCollector = collector.subscribe(notify);
  run = start();

  const current = (): Run => {
    if (run === undefined) throw new Error("the demo session is disposed");
    return run;
  };

  return {
    consent: () => current().tracker.consent,
    perform: (action) => {
      const { tracker, local } = current();
      const status = tracker.consent.get();
      if (status.state !== "granted") {
        return {
          kind: "ignored",
          state: status.state,
          ...(status.reason === undefined ? {} : { reason: status.reason }),
        };
      }
      const before = new Set(queuedEvents(local).map((event) => event.id));
      const dropped: { code: DropCode; message: string }[] = [];
      captured = dropped;
      try {
        if (action.kind === "page") tracker.page({ path: action.path });
        else tracker.track(action.name, action.properties);
      } finally {
        captured = undefined;
      }
      // What the tracker did is read back from what it stored, never inferred from what was asked.
      const recorded = queuedEvents(local).some((event) => !before.has(event.id));
      return { kind: recorded ? "recorded" : "dropped", dropped };
    },
    flush: () => {
      void current().tracker.flush();
    },
    probe: async (id) => {
      const text = probeBody(id, clock.now());
      try {
        const answer = collector.fetch(collector.endpoint, {
          method: "POST",
          credentials: "omit",
          mode: "cors",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          redirect: "error",
          headers: {
            "Content-Type": "application/json",
            "X-Idg-Write-Key": id === "wrong-key" ? "not_the_demo_key_000000" : collector.writeKey,
          },
          body: text,
        });
        // The collector lists a request as it receives it, so the last one is this call's.
        const reason = collector.requests().at(-1)?.reason;
        const { status } = await answer;
        return { kind: "answered", status, ...(reason === undefined ? {} : { reason }) };
      } catch {
        // A network that is down fails the call as it fails the tracker's; the list shows no request.
        return { kind: "failed" };
      }
    },
    dashboard: collector.dashboard,
    setNetwork: (mode) => {
      const { page } = current();
      if (mode === "offline") {
        page.setOnline(false);
        collector.setMode(mode);
        return;
      }
      collector.setMode(mode);
      page.setOnline(true);
    },
    view: () => {
      const { tracker, local, session } = current();
      const queued = queuedEvents(local);
      const flying = collector.inFlight();
      const waitingIds = new Set(queued.map((event) => event.id));
      return {
        consent: tracker.consent.get(),
        network: collector.mode(),
        storage: {
          local: local.entries(),
          session: session.entries(),
          counts: {
            writes: local.counts().writes + session.counts().writes,
            removals: local.counts().removals + session.counts().removals,
          },
        },
        waiting: queued.filter((event) => !flying.has(event.id)),
        inFlight: queued.filter((event) => flying.has(event.id)),
        delivered: collector.events().filter((event) => !waitingIds.has(event.id)),
        requests: collector.requests(),
        drops,
        limits: { ...collector.limits, shownDrops: DROPS_SHOWN },
      };
    },
    restart: () => {
      current().stop();
      run = undefined;
      collector.reset();
      drops = [];
      dropSerial = 0;
      run = start();
      notify();
    },
    subscribe,
    dispose: () => {
      run?.stop();
      run = undefined;
      stopCollector();
    },
  };
};
