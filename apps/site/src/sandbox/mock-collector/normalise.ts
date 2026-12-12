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

/** camis' own pattern for a host worth keeping: a name of the shape of a domain, never an address. */
const HOST_PATTERN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The referring origin's host in lower case, or none for an address (a bracketed one fails the pattern as well), a bare name or a port alone, as camis keeps it. */
const hostOf = (referrer: string): string | undefined => {
  const authority = referrer.replace(/^https?:\/\//, "");
  const host = authority.replace(/:[0-9]*$/, "").toLowerCase();
  return host.length <= 253 && HOST_PATTERN.test(host) ? host : undefined;
};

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
    const referrerHost = event.referrer === undefined ? undefined : hostOf(event.referrer);
    stored.push({
      id: event.id,
      name: event.name,
      occurredAt,
      ...(event.session === undefined ? {} : { sessionId: event.session }),
      ...(event.path === undefined ? {} : { path: pathOf(event.path) }),
      ...(referrerHost === undefined ? {} : { referrerHost }),
      ...(properties === undefined ? {} : { properties }),
    });
  }
  return { stored, skipped };
};
