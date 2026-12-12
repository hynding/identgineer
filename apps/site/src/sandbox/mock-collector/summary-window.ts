/** The time a summary covers, as camis' `summaryWindow` has it: whole UTC hours or days, the range before as long. */

export type SummaryRange = "24h" | "7d" | "30d";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const BUCKETS: Readonly<Record<SummaryRange, { readonly sizeMs: number; readonly count: number }>> =
  {
    "24h": { sizeMs: HOUR_MS, count: 24 },
    "7d": { sizeMs: DAY_MS, count: 7 },
    "30d": { sizeMs: DAY_MS, count: 30 },
  };

export interface SummaryWindow {
  readonly bucketMs: number;
  readonly buckets: number;
  readonly previousStart: number;
  readonly start: number;
  readonly end: number;
}

export const isSummaryRange = (value: unknown): value is SummaryRange =>
  value === "24h" || value === "7d" || value === "30d";

/**
 * Each range is half-open, [from, to). The range ends where the UTC hour (24h) or day (7d, 30d)
 * that holds `now` ends, so its last bucket is the one in progress; the range before ends where the
 * range starts.
 */
export const summaryWindow = (now: number, range: SummaryRange): SummaryWindow => {
  const { sizeMs, count } = BUCKETS[range];
  const end = Math.floor(now / sizeMs) * sizeMs + sizeMs;
  const start = end - count * sizeMs;
  return { bucketMs: sizeMs, buckets: count, previousStart: start - count * sizeMs, start, end };
};
