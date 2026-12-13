import type { StoredEvent } from "./normalise.ts";

/** An event as the collector stored it: what arrived, in what order, and when. */
export interface HeldEvent extends StoredEvent {
  /** From 1, in the order the events arrived. */
  readonly serial: number;
  readonly receivedAt: number;
}

export interface HeldEvents {
  readonly limit: number;
  /** How many of the ids it has seen it remembers: the newest. */
  readonly seenLimit: number;
  /** Stores what is new by its id; says how many were and how many the collector already held. */
  readonly add: (
    events: readonly StoredEvent[],
    receivedAt: number,
  ) => { readonly added: number; readonly repeated: number };
  readonly all: () => readonly HeldEvent[];
  readonly clear: () => void;
}

/**
 * The events the collector has accepted, newest last. The real endpoint de-duplicates on the id the
 * tracker made, so an event sent twice (its answer was lost) is held once, even after it has been
 * let go of. Past `limit` the oldest events are dropped, and past `seenLimit` the oldest ids are
 * forgotten, so what the page holds stays bounded however long the visit.
 */
export const createHeldEvents = (limit: number, seenLimit: number): HeldEvents => {
  let held: readonly HeldEvent[] = [];
  // A Set keeps the order its ids were added in, so the first is the oldest.
  let seen = new Set<string>();
  let serial = 0;
  return {
    limit,
    seenLimit,
    add: (events, receivedAt) => {
      const fresh: HeldEvent[] = [];
      let repeated = 0;
      for (const event of events) {
        if (seen.has(event.id)) {
          repeated += 1;
          continue;
        }
        seen.add(event.id);
        serial += 1;
        fresh.push({ ...event, serial, receivedAt });
      }
      held = Object.freeze([...held, ...fresh].slice(-limit));
      seen = new Set([...seen].slice(-seenLimit));
      return { added: fresh.length, repeated };
    },
    all: () => held,
    clear: () => {
      held = [];
      seen = new Set();
      serial = 0;
    },
  };
};
