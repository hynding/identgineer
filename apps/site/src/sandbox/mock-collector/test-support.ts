import type { TrackingBatch, TrackingEvent } from "@identgineer/tracking";
import { DEMO_WRITE_KEY } from "./limits.ts";
import type { StoredEvent } from "./normalise.ts";

export const START = Date.UTC(2026, 0, 1, 12, 0, 0);

/** The id of the n-th event: 22 characters of base64url, as the tracker makes them. */
export const idOf = (serial: number): string => `event${String(serial).padStart(17, "0")}`;

export const SESSION = "session000000000000001";

/** An event as the tracker would send it, at `START` plus `serial` seconds. */
export const eventOf = (serial: number, fields: Partial<TrackingEvent> = {}): TrackingEvent => ({
  id: idOf(serial),
  name: "plan_selected",
  at: START + serial * 1000,
  session: SESSION,
  path: "/shop/",
  properties: { plan: "pro" },
  ...fields,
});

/** The text of a fetch batch of these events. */
export const fetchBatchText = (events: readonly TrackingEvent[], sentAt = START): string =>
  JSON.stringify({ v: 1, sentAt, transport: "fetch", events } satisfies TrackingBatch);

/** The text of a beacon batch, which carries the key itself. */
export const beaconBatchText = (
  events: readonly TrackingEvent[],
  writeKey: string = DEMO_WRITE_KEY,
  sentAt = START,
): string =>
  JSON.stringify({ v: 1, sentAt, transport: "beacon", writeKey, events } satisfies TrackingBatch);

/** The row the collector would keep of `eventOf(serial)`. */
export const rowOf = (serial: number, fields: Partial<StoredEvent> = {}): StoredEvent => ({
  id: idOf(serial),
  name: "plan_selected",
  occurredAt: START + serial * 1000,
  sessionId: SESSION,
  path: "/shop/",
  properties: { plan: "pro" },
  ...fields,
});
