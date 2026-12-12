import type { PropertyValue, TrackingEvent } from "@identgineer/tracking";

/** The event `page()` records: always accepted, never with properties of its own. */
const PAGE_VIEW = "page_view";

/** camis' `MAX_EVENT_AGE_MS` and `MAX_EVENT_LEAD_MS`: how far a corrected time may lie behind and ahead. */
export const MAX_EVENT_AGE_MS = 25 * 60 * 60 * 1000;
export const MAX_EVENT_LEAD_MS = 5 * 60 * 1000;

/** What a property lets its key send: each event it allows, with the property keys it keeps. */
export interface IngestPolicy {
  readonly allowedEvents: ReadonlyMap<string, ReadonlySet<string>>;
}

/** What the collector stores of an event: the row, and not the visitor's id. */
export interface StoredEvent {
  readonly id: string;
  readonly name: string;
  /** Epoch milliseconds on the collector's clock. */
  readonly occurredAt: number;
  readonly sessionId?: string;
  readonly path?: string;
  readonly referrerHost?: string;
  readonly properties?: Readonly<Record<string, PropertyValue>>;
}

export interface Normalised {
  readonly stored: readonly StoredEvent[];
  /** Events not allowed, or outside the time window: skipped without a word, as camis does. */
  readonly skipped: number;
}

/** The path as camis keeps it with no query parameter allowed: cut at the query and at the fragment. */
const pathOf = (path: string): string => path.split(/[?#]/)[0] ?? "";

/** The host of a referring origin, in lower case, without its port. */
const hostOf = (referrer: string): string =>
  referrer
    .replace(/^https?:\/\//, "")
    .replace(/:[0-9]*$/, "")
    .toLowerCase();

const propertiesOf = (
  event: TrackingEvent,
  policy: IngestPolicy,
): Readonly<Record<string, PropertyValue>> | undefined | "skip" => {
  if (event.name === PAGE_VIEW) return undefined;
  const keys = policy.allowedEvents.get(event.name);
  if (keys === undefined) return "skip";
  const kept = Object.entries(event.properties ?? {}).filter(([key]) => keys.has(key));
  // fromEntries defines each key as data, so a key named __proto__ never reaches the prototype.
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
};

/**
 * The rows an accepted batch becomes, as camis' ingest makes them: each event's time on the
 * collector's clock (`at + (now - sentAt)`), skipped when it lies more than 25 hours back or more
 * than five minutes ahead; only the events and the property keys the policy lists; the path
 * without a query, the referrer as its host, and the visitor's `user` never.
 */
export const normaliseEvents = (
  events: readonly TrackingEvent[],
  context: { readonly sentAt: number; readonly now: number },
  policy: IngestPolicy,
): Normalised => {
  const stored: StoredEvent[] = [];
  let skipped = 0;
  for (const event of events) {
    const occurredAt = event.at + (context.now - context.sentAt);
    const properties = propertiesOf(event, policy);
    if (
      properties === "skip" ||
      occurredAt < context.now - MAX_EVENT_AGE_MS ||
      occurredAt > context.now + MAX_EVENT_LEAD_MS
    ) {
      skipped += 1;
      continue;
    }
    stored.push({
      id: event.id,
      name: event.name,
      occurredAt,
      ...(event.session === undefined ? {} : { sessionId: event.session }),
      ...(event.path === undefined ? {} : { path: pathOf(event.path) }),
      ...(event.referrer === undefined ? {} : { referrerHost: hostOf(event.referrer) }),
      ...(properties === undefined ? {} : { properties }),
    });
  }
  return { stored, skipped };
};
