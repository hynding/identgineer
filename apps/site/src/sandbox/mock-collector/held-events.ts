import type { TrackingEvent } from "@identgineer/tracking";

/** An event as the collector stored it: what arrived, in what order, and when. */
export interface HeldEvent extends TrackingEvent {
  /** From 1, in the order the events arrived. */
  readonly serial: number;
  readonly receivedAt: number;
}

export interface HeldEvents {
  readonly limit: number;
  /** Stores what is new by its id; says how many were and how many the collector already held. */
  readonly add: (
    events: readonly TrackingEvent[],
    receivedAt: number,
  ) => { readonly added: number; readonly repeated: number };
  readonly all: () => readonly HeldEvent[];
  readonly clear: () => void;
}

/**
 * The events the collector has accepted, newest last. The real endpoint de-duplicates on the id the
 * tracker made, so an event sent twice (its answer was lost) is held once. Past `limit` the oldest
 * are dropped, so what the page holds stays bounded however long the visit.
 */
export const createHeldEvents = (limit: number): HeldEvents => {
  let held: readonly HeldEvent[] = [];
  let serial = 0;
  return {
    limit,
    add: (events, receivedAt) => {
      const known = new Set(held.map((event) => event.id));
      const fresh: HeldEvent[] = [];
      let repeated = 0;
      for (const event of events) {
        if (known.has(event.id)) {
          repeated += 1;
          continue;
        }
        known.add(event.id);
        serial += 1;
        fresh.push({ ...event, serial, receivedAt });
      }
      held = Object.freeze([...held, ...fresh].slice(-limit));
      return { added: fresh.length, repeated };
    },
    all: () => held,
    clear: () => {
      held = [];
      serial = 0;
    },
  };
};
