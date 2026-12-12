import { parseTrackingEvent, type PropertyValue, type StorageLike } from "@identgineer/tracking";
import { STORAGE_QUOTA_CHARACTERS } from "./demo-storage.ts";

/**
 * Where the tracker keeps the events it has not delivered, while consent stands. The package does not
 * export it; `demo-session.test.ts` writes through a real tracker and reads the queue back from here,
 * so a change of the key is a failing test and not a page that shows nothing.
 */
export const QUEUE_KEY = "idg.tracking.queue.v1";

/** What the page shows of a waiting event. Never its session, which a stored queue does not hold. */
export interface QueuedEvent {
  readonly id: string;
  readonly name: string;
  readonly at: number;
  readonly path?: string;
  readonly properties?: Readonly<Record<string, PropertyValue>>;
}

/**
 * The events in the stored queue, oldest first: what the tracker still has to deliver, read from
 * the storage it was given, as it reads it itself. A text that is not a queue the tracker wrote,
 * or is longer than the storage could have held, is none: the page shows what is there and never throws.
 */
export const queuedEvents = (storage: Pick<StorageLike, "getItem">): readonly QueuedEvent[] => {
  const text = storage.getItem(QUEUE_KEY);
  if (text === null || text.length > STORAGE_QUOTA_CHARACTERS) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return [];
  if (Object.keys(parsed).sort().join(",") !== "events,v") return [];
  const { v, events } = parsed as { v: unknown; events: unknown };
  if (v !== 1 || !Array.isArray(events)) return [];
  const queued: QueuedEvent[] = [];
  for (const item of events as unknown[]) {
    const result = parseTrackingEvent(item);
    if (!result.ok) return [];
    const { id, name, at, path, properties } = result.value;
    queued.push({
      id,
      name,
      at,
      ...(path === undefined ? {} : { path }),
      ...(properties === undefined ? {} : { properties }),
    });
  }
  return queued;
};
