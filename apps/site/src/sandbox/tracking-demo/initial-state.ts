import type { EventPage, StatSummary } from "@identgineer/components";
import type { DemoView } from "./demo-session.ts";
import {
  DEMO_PROPERTY,
  MAX_HELD_EVENTS,
  MAX_LOGGED_REQUESTS,
  MAX_SEEN_EVENT_IDS,
} from "../mock-collector/limits.ts";
import { DROPS_SHOWN } from "./demo-session.ts";

/** The range of the demo's dashboard and the rows of a page of its table: the page states both. */
export const INITIAL_SUMMARY_RANGE = "24h" as const;
export const INITIAL_EVENTS_PER_PAGE = 10;

/**
 * What a new session shows of itself. The page is drawn on the server with it, so that what the
 * browser paints first is what the script then finds, and nothing below it moves when the script
 * runs. `initial-state.test.ts` holds it equal to what a new session says.
 */
export const INITIAL_VIEW: DemoView = Object.freeze({
  consent: { state: "unknown", decidedAt: null },
  network: "online",
  storage: { local: [], session: [], counts: { writes: 0, removals: 0 } },
  waiting: [],
  inFlight: [],
  delivered: [],
  requests: [],
  drops: [],
  limits: {
    heldEvents: MAX_HELD_EVENTS,
    loggedRequests: MAX_LOGGED_REQUESTS,
    seenEventIds: MAX_SEEN_EVENT_IDS,
    shownDrops: DROPS_SHOWN,
  },
});

const SERIES = Object.freeze(Array.from({ length: 24 }, () => 0));
const NONE = Object.freeze({ value: 0, previous: 0, series: SERIES });

/** What the dashboard's source reads from an endpoint that holds nothing, over the range. */
export const INITIAL_SUMMARY: StatSummary = Object.freeze({
  propertyId: DEMO_PROPERTY.documentId,
  range: INITIAL_SUMMARY_RANGE,
  visitors: NONE,
  pageViews: NONE,
  events: NONE,
});

export const INITIAL_EVENT_PAGE: EventPage = Object.freeze({ events: [], total: 0 });
