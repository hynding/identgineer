import type { Clock } from "@identgineer/identity";
import { THROTTLE_WINDOW_MS } from "./limits.ts";

interface Window {
  readonly start: number;
  count: number;
}

export interface Throttle {
  /** Takes a turn of the bucket: undefined when allowed, else the seconds until its window ends. */
  readonly take: (key: string, perMinute: number) => number | undefined;
  readonly reset: () => void;
  /** How many buckets are held, which windows that ended no longer are. */
  readonly size: () => number;
}

/**
 * Counts turns in fixed windows of a minute, as camis' rate limits do, on the clock it is given.
 * Buckets are keyed by text a visitor chooses, so they live in a `Map` and the windows that ended
 * are dropped at each turn: a visitor who invents a thousand names leaves none behind a minute later.
 */
export const createThrottle = (clock: Pick<Clock, "now">): Throttle => {
  const windows = new Map<string, Window>();
  return {
    take: (key, perMinute) => {
      const now = clock.now();
      for (const [name, window] of windows) {
        if (now - window.start >= THROTTLE_WINDOW_MS) windows.delete(name);
      }
      let window = windows.get(key);
      if (window === undefined) {
        window = { start: now, count: 0 };
        windows.set(key, window);
      }
      window.count += 1;
      if (window.count <= perMinute) return undefined;
      return Math.max(1, Math.ceil((window.start + THROTTLE_WINDOW_MS - now) / 1000));
    },
    reset: () => {
      windows.clear();
    },
    size: () => windows.size,
  };
};
