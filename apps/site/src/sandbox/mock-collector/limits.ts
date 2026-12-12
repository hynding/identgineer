/** The rules the mock collector enforces and the numbers the page states, in one place. */

/**
 * The address the demo's tracker is given as its endpoint. It is on a reserved top-level domain, so
 * it names no real host, and nothing ever opens a connection to it: the tracker's `fetch` is the mock.
 */
export const COLLECTOR_ENDPOINT = "https://collector.demo.invalid/api/ingest/events";

/** The address the demo's dashboard source is given: the mock answers it, as above. */
export const DASHBOARD_BASE_URL = "https://cms.demo.invalid";

/** The public, write-only key of the one property the mock collector knows. It is shown on the page. */
export const DEMO_WRITE_KEY = "demo_write_key_0123456789";

/** The property the dashboard lists, as the CMS's content API names it. */
export const DEMO_PROPERTY = Object.freeze({
  documentId: "demo-property",
  name: "Demo shop",
  domain: "shop.demo.example",
});

/** Events the collector holds: past it the oldest are dropped, so a long visit stays small. */
export const MAX_HELD_EVENTS = 100;

/**
 * Event ids the collector remembers having seen, newest first to be kept. The real endpoint refuses
 * an id it ever stored; this one forgets the oldest ids past the cap, so memory stays bounded.
 */
export const MAX_SEEN_EVENT_IDS = 1000;

/** Requests the collector lists: the oldest are dropped past it. */
export const MAX_LOGGED_REQUESTS = 50;

/** The seconds a throttled collector asks the tracker to wait, as a `Retry-After` header. */
export const THROTTLE_RETRY_AFTER_SECONDS = 10;

/**
 * How long the collector takes to answer a request, on the clock it is given. Without it an answer
 * would come before the page could draw the request as in flight.
 */
export const ANSWER_DELAY_MS = 600;

/** Events of one request the log keeps in full: the count of the rest is kept. */
export const MAX_LOGGED_EVENTS_PER_REQUEST = 20;
