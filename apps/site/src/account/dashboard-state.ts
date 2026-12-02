import {
  STAT_RANGES,
  type DashboardErrorCode,
  type StatMetric,
  type StatRange,
  type StatSummary,
  type TrackedProperty,
} from "@identgineer/components";

export const DEFAULT_RANGE: StatRange = "7d";

export const RANGE_LABELS: Readonly<Record<StatRange, string>> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};

/** What a range's series counts by, and what it is compared with. */
const RANGE_TERMS: Readonly<Record<StatRange, { readonly step: string; readonly before: string }>> =
  {
    "24h": { step: "hour", before: "the 24 hours before" },
    "7d": { step: "day", before: "the 7 days before" },
    "30d": { step: "day", before: "the 30 days before" },
  };

export interface DashboardChoice {
  readonly propertyId: string | undefined;
  readonly range: StatRange;
}

function only(search: URLSearchParams, name: string): string | undefined {
  const values = search.getAll(name);
  return values.length === 1 ? values[0] : undefined;
}

function isRange(value: string | undefined): value is StatRange {
  return (STAT_RANGES as readonly (string | undefined)[]).includes(value);
}

/**
 * The property and range to show: those the address names when the property is one of the
 * visitor's and the range is one there is, and otherwise the first property over seven days. An id
 * from the address is only ever compared with the visitor's own list, never sent as it is.
 */
export function dashboardChoice(
  search: string,
  properties: readonly TrackedProperty[],
): DashboardChoice {
  const query = new URLSearchParams(search);
  const asked = only(query, "property");
  const range = only(query, "range");
  const chosen = properties.find((property) => property.id === asked) ?? properties[0];
  return { propertyId: chosen?.id, range: isRange(range) ? range : DEFAULT_RANGE };
}

/** The address's query for a choice, so a reload or a shared link shows the same. */
export function dashboardSearch({ propertyId, range }: DashboardChoice): string {
  const query = new URLSearchParams();
  if (propertyId !== undefined) query.set("property", propertyId);
  query.set("range", range);
  return `?${query.toString()}`;
}

/** One figure as idg-stat and idg-sparkline draw it. */
export interface StatFigure {
  readonly label: string;
  readonly value: string;
  readonly delta?: string;
  readonly direction: "up" | "down" | "flat";
  readonly period?: string;
  readonly series: readonly number[];
  readonly seriesLabel: string;
}

const COUNT = new Intl.NumberFormat("en");

function change(
  metric: StatMetric,
  before: string,
): Pick<StatFigure, "delta" | "direction" | "period"> {
  const { value, previous } = metric;
  if (previous === undefined) return { direction: "flat" };
  const direction = value > previous ? "up" : value < previous ? "down" : "flat";
  // A rise from nothing has no percentage; the direction alone says it.
  if (previous === 0 && value !== 0) return { direction };
  const percent = previous === 0 ? 0 : Math.round((Math.abs(value - previous) / previous) * 100);
  return { delta: `${String(percent)}%`, direction, period: `vs ${before}` };
}

/** The summary's three figures, each with its change against the range before and its series. */
export function statFigures(summary: StatSummary): readonly StatFigure[] {
  const { step, before } = RANGE_TERMS[summary.range];
  const range = RANGE_LABELS[summary.range].toLowerCase();
  const figure = (label: string, metric: StatMetric): StatFigure => ({
    label,
    value: COUNT.format(metric.value),
    ...change(metric, before),
    series: metric.series,
    seriesLabel: `${label} per ${step}, ${range}`,
  });
  return [
    figure("Visitors", summary.visitors),
    figure("Page views", summary.pageViews),
    figure("Events", summary.events),
  ];
}

const CODES: readonly DashboardErrorCode[] = [
  "unauthenticated",
  "forbidden",
  "not-found",
  "unavailable",
  "invalid-request",
  "invalid-response",
];

/** The code of a failure the dashboard's source gave, and anything else as the server out of reach. */
export function failureCode(error: unknown): DashboardErrorCode {
  const code: unknown =
    typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return CODES.find((known) => known === code) ?? "unavailable";
}

/** What the page says of each failure: fixed words, so nothing a server sends is shown. */
export const FAILURE_TEXT: Readonly<Record<DashboardErrorCode, string>> = {
  unauthenticated: "Your session has ended. Sign in again to see your properties.",
  forbidden: "This property is not one of yours, or it no longer exists.",
  "not-found": "This property is not one of yours, or it no longer exists.",
  unavailable: "The server could not be reached, or it is busy. Try again in a moment.",
  "invalid-request": "That could not be asked for. Reload the page and try again.",
  "invalid-response": "The server's answer could not be read. Try again in a moment.",
};

/**
 * A counter of one kind of request: each call starts a request and gives a check that says whether
 * it is still the latest, so an answer that arrives after the visitor moved on is dropped.
 */
export function latestOnly(): () => () => boolean {
  let latest = 0;
  return () => {
    latest += 1;
    const mine = latest;
    return () => mine === latest;
  };
}
