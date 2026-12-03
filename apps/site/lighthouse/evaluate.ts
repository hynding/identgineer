import { CATEGORIES, scoreWithout, type CategoryId, type RunSummary } from "./summary.ts";

/** How many times each page is measured: the median of an odd number of runs is one of them. */
export const RUNS = 5;

/** What one page may not exceed (or, for the scores, fall under). */
export interface Budget {
  /** The least each category's score may be, from 0 to 1. */
  readonly scores: Readonly<Record<CategoryId, number>>;
  readonly largestContentfulPaintMs: number;
  readonly totalBlockingTimeMs: number;
  readonly cumulativeLayoutShift: number;
  readonly javascriptBytes: number;
  readonly cssBytes: number;
  readonly fontBytes: number;
  readonly imageBytes: number;
  readonly requestCount: number;
}

/** The median of the runs, measurement by measurement: what a page is judged by. */
export type Medians = Pick<RunSummary, "scores" | "metrics" | "bytes" | "requestCount"> & {
  readonly benchmarkIndex: number;
};

export interface PageOutcome {
  readonly page: string;
  readonly medians: Medians;
  /** The runs it was judged by, in the order they were taken. */
  readonly runs: readonly RunSummary[];
  readonly violations: readonly string[];
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  const lower = sorted[middle - 1];
  if (upper === undefined) throw new Error("The median of no values is undefined");
  return sorted.length % 2 === 1 || lower === undefined ? upper : (lower + upper) / 2;
}

function scoreOf(run: RunSummary, category: CategoryId, excluded: readonly string[]): number {
  const audits = run.weighted[category];
  return audits.some(({ id }) => excluded.includes(id))
    ? scoreWithout(audits, excluded)
    : run.scores[category];
}

function medianOf(runs: readonly RunSummary[], pick: (run: RunSummary) => number): number {
  return median(runs.map(pick));
}

function mediansOf(runs: readonly RunSummary[], excluded: readonly string[]): Medians {
  return {
    benchmarkIndex: medianOf(runs, (run) => run.benchmarkIndex),
    scores: Object.fromEntries(
      CATEGORIES.map((category) => [
        category,
        medianOf(runs, (run) => scoreOf(run, category, excluded)),
      ]),
    ) as Record<CategoryId, number>,
    metrics: {
      largestContentfulPaintMs: medianOf(runs, (run) => run.metrics.largestContentfulPaintMs),
      totalBlockingTimeMs: medianOf(runs, (run) => run.metrics.totalBlockingTimeMs),
      cumulativeLayoutShift: medianOf(runs, (run) => run.metrics.cumulativeLayoutShift),
    },
    bytes: {
      javascript: medianOf(runs, (run) => run.bytes.javascript),
      css: medianOf(runs, (run) => run.bytes.css),
      font: medianOf(runs, (run) => run.bytes.font),
      image: medianOf(runs, (run) => run.bytes.image),
    },
    requestCount: medianOf(runs, (run) => run.requestCount),
  };
}

const CATEGORY_NAMES: Readonly<Record<CategoryId, string>> = {
  performance: "performance",
  accessibility: "accessibility",
  "best-practices": "best practices",
  seo: "SEO",
};

/** Two decimals at most, without a trailing zero: 94.99, not 95.0, for a score under the floor. */
function plain(value: number): string {
  return String(Number(value.toFixed(2)));
}

interface Limit {
  readonly name: string;
  readonly value: number;
  readonly limit: number;
  readonly unit: string;
  readonly direction: "over" | "below";
}

function limitsOf(medians: Medians, budget: Budget): Limit[] {
  const { metrics, bytes } = medians;
  const over = (name: string, value: number, limit: number, unit = ""): Limit => ({
    name,
    value,
    limit,
    unit,
    direction: "over",
  });
  return [
    ...CATEGORIES.map((category): Limit => ({
      name: `${CATEGORY_NAMES[category]} score`,
      value: medians.scores[category] * 100,
      limit: budget.scores[category] * 100,
      unit: "",
      direction: "below",
    })),
    over(
      "largest contentful paint",
      metrics.largestContentfulPaintMs,
      budget.largestContentfulPaintMs,
      " ms",
    ),
    over("total blocking time", metrics.totalBlockingTimeMs, budget.totalBlockingTimeMs, " ms"),
    over("cumulative layout shift", metrics.cumulativeLayoutShift, budget.cumulativeLayoutShift),
    over("JavaScript", bytes.javascript, budget.javascriptBytes, " bytes"),
    over("CSS", bytes.css, budget.cssBytes, " bytes"),
    over("fonts", bytes.font, budget.fontBytes, " bytes"),
    over("images", bytes.image, budget.imageBytes, " bytes"),
    over("", medians.requestCount, budget.requestCount, " requests"),
  ];
}

function breaksLimit({ value, limit, direction }: Limit): boolean {
  return direction === "over" ? value > limit : value < limit;
}

function describeLimit({ name, value, limit, unit, direction }: Limit): string {
  const measured = name === "" ? `${plain(value)}${unit}` : `${name} ${plain(value)}${unit}`;
  return `${measured} is ${direction} the budget of ${plain(limit)}${unit}`;
}

/** The addresses the page asked for that are not on the server it was served by, each once. */
function foreignRequests(runs: readonly RunSummary[], origins: readonly string[]): string[] {
  const urls = runs.flatMap((run) => run.requestUrls);
  return [...new Set(urls)].filter(
    (url) => !origins.some((origin) => url.startsWith(`${origin}/`)),
  );
}

function unusedExclusions(runs: readonly RunSummary[], excluded: readonly string[]): string[] {
  return excluded.filter(
    (audit) =>
      !runs.some((run) =>
        CATEGORIES.some((category) =>
          run.weighted[category].some(({ id, score }) => id === audit && score < 1),
        ),
      ),
  );
}

export interface PageCheck {
  /** The page's name in the budgets and in what is reported: its address, with any query. */
  readonly page: string;
  /** The address every run must have ended at. */
  readonly expectedUrl: string;
  /** The origins of the local servers the page may ask: its own, and the fake CMS of a build with one. */
  readonly origins: readonly string[];
  readonly runs: readonly RunSummary[];
  readonly budget: Budget;
  /** The audits the page's score is worked out without; each must fail somewhere to be needed. */
  readonly excludedAudits: readonly string[];
}

/**
 * Judges a page by the median of its runs. A page is also refused when it was not measured as
 * asked: too few runs, a request that left the local server, a redirect, or an exclusion that
 * excludes nothing.
 */
export function checkPage({
  page,
  expectedUrl,
  origins,
  runs,
  budget,
  excludedAudits,
}: PageCheck): PageOutcome {
  const medians = mediansOf(runs, excludedAudits);
  const problems: string[] = [];
  if (runs.length !== RUNS)
    problems.push(`${String(runs.length)} runs were measured, not ${String(RUNS)}`);
  for (const url of foreignRequests(runs, origins)) {
    problems.push(`a request to ${url} is not to a local server (${origins.join(", ")})`);
  }
  for (const url of new Set(runs.map((run) => run.url))) {
    if (url !== expectedUrl) problems.push(`the page ended at ${url}, not at ${expectedUrl}`);
  }
  for (const audit of unusedExclusions(runs, excludedAudits)) {
    problems.push(`the exclusion of "${audit}" is unused, as the audit passes in every run`);
  }
  problems.push(...limitsOf(medians, budget).filter(breaksLimit).map(describeLimit));
  return { page, medians, runs, violations: problems.map((problem) => `${page}: ${problem}`) };
}
