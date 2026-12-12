import type {
  Clock,
  FetchInit,
  FetchLike,
  PropertyValue,
  SendBeaconLike,
  TrackingEvent,
} from "@identgineer/tracking";
import type { CmsDashboardFetch } from "@identgineer/tracking/dashboard";
import { abortError, abortable } from "../mock-common/abortable.ts";
import { createNotifier } from "../mock-common/notifier.ts";
import { createDashboardFetch } from "./dashboard-fetch.ts";
import { createHeldEvents, type HeldEvent } from "./held-events.ts";
import { judgeBatch, type BatchRequest } from "./judge-batch.ts";
import {
  ANSWER_DELAY_MS,
  COLLECTOR_ENDPOINT,
  DASHBOARD_BASE_URL,
  DEMO_WRITE_KEY,
  MAX_HELD_EVENTS,
  MAX_LOGGED_EVENTS_PER_REQUEST,
  MAX_LOGGED_REQUESTS,
  MAX_SEEN_EVENT_IDS,
  THROTTLE_RETRY_AFTER_SECONDS,
} from "./limits.ts";
import { normaliseEvents, type IngestPolicy } from "./normalise.ts";

/** What the visitor switches: a network that is down, or a collector that asks the tracker to slow down. */
export type NetworkMode = "online" | "offline" | "throttled";

/** What the page may show of an event a request carried, as the tracker minimised it. */
export interface LoggedEvent {
  readonly name: string;
  readonly at: number;
  readonly path?: string;
  readonly properties?: Readonly<Record<string, PropertyValue>>;
}

/** What the page may show of a request the collector received: its answer, and what it kept. */
export interface LoggedRequest {
  /** From 1, in the order the requests were received. */
  readonly id: number;
  readonly via: "fetch" | "beacon";
  readonly receivedAt: number;
  readonly status: number;
  /** Why a batch was refused or throttled; the real endpoint sends no body, the page is told. */
  readonly reason?: string;
  readonly retryAfterSeconds?: number;
  /** The events of a batch that was valid, and none of one that was not. */
  readonly eventCount: number;
  readonly stored: number;
  readonly repeated: number;
  readonly skipped: number;
  /** The first `MAX_LOGGED_EVENTS_PER_REQUEST` of them. */
  readonly events: readonly LoggedEvent[];
}

export interface MockCollectorOptions {
  /** Time and timers, for the delay of an answer and the time events are stamped with. */
  readonly clock: Clock;
  /** The events and property keys the collector keeps. */
  readonly policy: IngestPolicy;
}

export interface MockCollector {
  readonly endpoint: string;
  readonly writeKey: string;
  /** What the tracker is given as its `fetch`. The page's own `fetch` is never replaced. */
  readonly fetch: FetchLike;
  /** What the tracker is given as its `sendBeacon`. */
  readonly sendBeacon: SendBeaconLike;
  /** What the dashboard source is given: the CMS's reads, answered from the events held. */
  readonly dashboard: { readonly baseUrl: string; readonly fetch: CmsDashboardFetch };
  readonly mode: () => NetworkMode;
  readonly setMode: (mode: NetworkMode) => void;
  /** The latest requests, oldest first. */
  readonly requests: () => readonly LoggedRequest[];
  readonly events: () => readonly HeldEvent[];
  /** The ids of the events of requests the collector has received and not yet answered. */
  readonly inFlight: () => ReadonlySet<string>;
  readonly limits: {
    readonly heldEvents: number;
    readonly loggedRequests: number;
    readonly seenEventIds: number;
  };
  /** "Start again": every event and request is gone, the network is up, and an unanswered request fails. */
  readonly reset: () => void;
  /** Calls the listener after each change; returns the function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
}

const networkFailure = (): TypeError => new TypeError("Failed to fetch");

/** A header as a browser's `Headers` reads it, from whatever a caller gave; nothing for what it cannot read. */
const headerOf = (headers: unknown, name: string): string | undefined => {
  try {
    return new Headers(headers as HeadersInit).get(name) ?? undefined;
  } catch {
    return undefined;
  }
};

const textOf = (body: unknown): string => (typeof body === "string" ? body : "");

const summarised = (events: readonly TrackingEvent[]): readonly LoggedEvent[] =>
  events.slice(0, MAX_LOGGED_EVENTS_PER_REQUEST).map((event) => ({
    name: event.name,
    at: event.at,
    ...(event.path === undefined ? {} : { path: event.path }),
    ...(event.properties === undefined ? {} : { properties: event.properties }),
  }));

/**
 * A stand-in for the CMS's ingest endpoint and its dashboard reads that lives in the page. It has
 * the tracker's `fetch` and `sendBeacon` and the dashboard source's `fetch`, keeps what it accepts in
 * memory (at most `MAX_HELD_EVENTS`), and judges every request as the real endpoint does (see
 * `judge-batch.ts`), including the answers the visitor can switch it to: a network that is down, and
 * a throttle that asks the tracker to wait. It lists each request it receives, with the answer it
 * gave and not the write key; it opens no connection and reads nothing of the page.
 */
export const createMockCollector = (options: MockCollectorOptions): MockCollector => {
  const { clock, policy } = options;
  const held = createHeldEvents(MAX_HELD_EVENTS, MAX_SEEN_EVENT_IDS);
  const { subscribe, notify } = createNotifier();
  let log: readonly LoggedRequest[] = [];
  let serial = 0;
  let mode: NetworkMode = "online";
  /** Counted up by "Start again", so that an answer is never for the run it was not asked in. */
  let epoch = 0;
  const unanswered = new Map<number, ReadonlySet<string>>();
  let nextRequest = 0;

  const answerOf = (request: BatchRequest) => {
    const verdict = judgeBatch(request, (key) => key === DEMO_WRITE_KEY);
    const now = clock.now();
    const entry = (fields: Omit<LoggedRequest, "id" | "via" | "receivedAt">): LoggedRequest => ({
      id: (serial += 1),
      via: request.via,
      receivedAt: now,
      ...fields,
    });
    if (verdict.status !== 202) {
      return {
        status: verdict.status,
        events: [] as readonly TrackingEvent[],
        logged: entry({
          status: verdict.status,
          reason: verdict.reason,
          eventCount: 0,
          stored: 0,
          repeated: 0,
          skipped: 0,
          events: [],
        }),
      };
    }
    const { events } = verdict;
    const base = { eventCount: events.length, events: summarised(events) };
    if (mode === "throttled") {
      return {
        status: 429,
        events,
        retryAfter: THROTTLE_RETRY_AFTER_SECONDS,
        logged: entry({
          ...base,
          status: 429,
          reason: "throttled",
          retryAfterSeconds: THROTTLE_RETRY_AFTER_SECONDS,
          stored: 0,
          repeated: 0,
          skipped: 0,
        }),
      };
    }
    const { stored, skipped } = normaliseEvents(events, { sentAt: verdict.sentAt, now }, policy);
    const { added, repeated } = held.add(stored, now);
    return {
      status: 202,
      events,
      logged: entry({ ...base, status: 202, stored: added, repeated, skipped }),
    };
  };

  const record = (logged: LoggedRequest): void => {
    log = Object.freeze([...log, logged].slice(-MAX_LOGGED_REQUESTS));
  };

  const fetch: FetchLike = (input, init?: FetchInit) => {
    if (init?.signal?.aborted === true) return Promise.reject(abortError());
    if (input !== COLLECTOR_ENDPOINT || mode === "offline") return Promise.reject(networkFailure());
    const answer = answerOf({
      via: "fetch",
      contentType: headerOf(init?.headers, "content-type"),
      writeKeyHeader: headerOf(init?.headers, "x-idg-write-key"),
      body: textOf(init?.body),
    });
    record(answer.logged);
    const mine = epoch;
    const request = (nextRequest += 1);
    unanswered.set(request, new Set(answer.events.map((event) => event.id)));
    notify();
    const response = new Response(null, {
      status: answer.status,
      headers: answer.retryAfter === undefined ? {} : { "Retry-After": String(answer.retryAfter) },
    });
    const release = (): void => {
      if (unanswered.delete(request)) notify();
    };
    const waiting = new Promise<Response>((resolve, reject) => {
      clock.setTimeout(() => {
        release();
        if (epoch === mine) resolve(response);
        else reject(networkFailure());
      }, ANSWER_DELAY_MS);
    });
    init?.signal?.addEventListener("abort", release, { once: true });
    return abortable(waiting, init?.signal);
  };

  const sendBeacon: SendBeaconLike = (url, data) => {
    if (url !== COLLECTOR_ENDPOINT || typeof data !== "string" || mode === "offline") return false;
    record(
      answerOf({ via: "beacon", contentType: undefined, writeKeyHeader: undefined, body: data })
        .logged,
    );
    notify();
    return true;
  };

  const dashboard = createDashboardFetch({ events: held.all, now: () => clock.now() });

  return {
    endpoint: COLLECTOR_ENDPOINT,
    writeKey: DEMO_WRITE_KEY,
    fetch,
    sendBeacon,
    dashboard: { baseUrl: DASHBOARD_BASE_URL, fetch: dashboard },
    mode: () => mode,
    setMode: (next) => {
      if (next === mode) return;
      mode = next;
      notify();
    },
    requests: () => log,
    events: held.all,
    inFlight: () => new Set([...unanswered.values()].flatMap((ids) => [...ids])),
    limits: {
      heldEvents: MAX_HELD_EVENTS,
      loggedRequests: MAX_LOGGED_REQUESTS,
      seenEventIds: MAX_SEEN_EVENT_IDS,
    },
    reset: () => {
      epoch += 1;
      held.clear();
      log = [];
      serial = 0;
      mode = "online";
      unanswered.clear();
      notify();
    },
    subscribe,
  };
};
