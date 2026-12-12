import type { HeldEvent } from "./held-events.ts";
import { DEMO_PROPERTY } from "./limits.ts";
import { summaryWindow, type SummaryRange } from "./summary-window.ts";

const PAGE_VIEW = "page_view";

interface Metric {
  readonly value: number;
  readonly previous: number;
  readonly series: number[];
}

export interface SummaryData {
  readonly propertyId: string;
  readonly range: SummaryRange;
  readonly visitors: Metric;
  readonly pageViews: Metric;
  readonly events: Metric;
}

const distinct = (rows: readonly HeldEvent[]): number =>
  new Set(rows.flatMap((row) => (row.sessionId === undefined ? [] : [row.sessionId]))).size;

/**
 * The figures of the range ending in the hour or day that holds `now`, as camis' summary has them:
 * events and page views counted in each bucket, visitors as the distinct sessions of each bucket and
 * of the whole range (a visitor seen in two buckets counts once), and the range before.
 */
export const summaryOf = (
  rows: readonly HeldEvent[],
  range: SummaryRange,
  now: number,
): SummaryData => {
  const window = summaryWindow(now, range);
  const inRange = rows.filter(
    (row) => row.occurredAt >= window.start && row.occurredAt < window.end,
  );
  const before = rows.filter(
    (row) => row.occurredAt >= window.previousStart && row.occurredAt < window.start,
  );
  const buckets = Array.from({ length: window.buckets }, (): HeldEvent[] => []);
  for (const row of inRange) {
    buckets[Math.floor((row.occurredAt - window.start) / window.bucketMs)]?.push(row);
  }
  const pageViews = (list: readonly HeldEvent[]): number =>
    list.filter((row) => row.name === PAGE_VIEW).length;
  return {
    propertyId: DEMO_PROPERTY.documentId,
    range,
    visitors: {
      value: distinct(inRange),
      previous: distinct(before),
      series: buckets.map(distinct),
    },
    pageViews: {
      value: pageViews(inRange),
      previous: pageViews(before),
      series: buckets.map(pageViews),
    },
    events: {
      value: inRange.length,
      previous: before.length,
      series: buckets.map((bucket) => bucket.length),
    },
  };
};

export type SortField = "occurredAt" | "name" | "id";

export interface EventsQuery {
  readonly page: number;
  readonly pageSize: number;
  /** In the order given, each by a field and a direction. */
  readonly sort: readonly { readonly field: SortField; readonly descending: boolean }[];
}

const compare = (field: SortField, first: HeldEvent, second: HeldEvent): number => {
  if (field === "name") return first.name < second.name ? -1 : first.name > second.name ? 1 : 0;
  const [a, b] =
    field === "occurredAt" ? [first.occurredAt, second.occurredAt] : [first.serial, second.serial];
  return a - b;
};

/** One page of the content API's events, with its pagination, in the CMS's own shape. */
export const eventsPage = (rows: readonly HeldEvent[], query: EventsQuery) => {
  const sorted = [...rows].sort((first, second) => {
    for (const { field, descending } of query.sort) {
      const order = compare(field, first, second);
      if (order !== 0) return descending ? -order : order;
    }
    return 0;
  });
  const from = (query.page - 1) * query.pageSize;
  return {
    data: sorted.slice(from, from + query.pageSize).map((row) => ({
      documentId: `event-${String(row.serial)}`,
      name: row.name,
      occurredAt: new Date(row.occurredAt).toISOString(),
      ...(row.path === undefined ? {} : { path: row.path }),
      ...(row.properties === undefined ? {} : { properties: row.properties }),
    })),
    meta: {
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        pageCount: Math.ceil(rows.length / query.pageSize),
        total: rows.length,
      },
    },
  };
};
