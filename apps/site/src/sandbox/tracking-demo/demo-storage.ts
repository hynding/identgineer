import type { StorageLike } from "@identgineer/tracking";
import { createNotifier } from "../mock-common/notifier.ts";

/** What the demo's storage holds at most, in characters of keys and values together. */
export const STORAGE_QUOTA_CHARACTERS = 20_000;

export interface StorageEntry {
  readonly key: string;
  readonly characters: number;
}

export interface DemoStorage extends StorageLike {
  /** Each key and the characters of its value, in the order the keys were first written. */
  readonly entries: () => readonly StorageEntry[];
  /** The writes and the removals that changed something: what the page shows to say nothing was stored. */
  readonly counts: () => { readonly writes: number; readonly removals: number };
  readonly subscribe: (listener: () => void) => () => void;
  readonly clear: () => void;
}

/**
 * A `Storage` in memory, for a tracker that must write nowhere else. It is the tracker's
 * `localStorage` or `sessionStorage` and the browser's own are never given to it. Its keys live in a
 * `Map`, so no key can reach a prototype, and a write past the quota is refused as a full browser's is.
 */
export const createDemoStorage = (): DemoStorage => {
  const values = new Map<string, string>();
  const { subscribe, notify } = createNotifier();
  let writes = 0;
  let removals = 0;

  const characters = (): number =>
    [...values].reduce((sum, [key, value]) => sum + key.length + value.length, 0);

  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      const text = String(value);
      const others =
        characters() - (values.has(key) ? key.length + (values.get(key)?.length ?? 0) : 0);
      if (others + key.length + text.length > STORAGE_QUOTA_CHARACTERS) {
        throw new DOMException("The demo's storage is full.", "QuotaExceededError");
      }
      values.set(key, text);
      writes += 1;
      notify();
    },
    removeItem: (key) => {
      if (!values.delete(key)) return;
      removals += 1;
      notify();
    },
    entries: () => [...values].map(([key, value]) => ({ key, characters: value.length })),
    counts: () => ({ writes, removals }),
    subscribe,
    clear: () => {
      values.clear();
      writes = 0;
      removals = 0;
      notify();
    },
  };
};
