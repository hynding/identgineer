import {
  CATEGORIES,
  endedWhereAsked,
  scoreWithout,
  type CategoryId,
  type RunSummary,
} from "./summary.ts";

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
  /** The page's HTML documents, its frames' with its own. */
  readonly documentBytes: number;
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
  /**
   * Whether a second measurement may be asked for: the page broke a budget, and only the budgets of
   * the times a busy machine stretches (the performance score, the largest contentful paint, the
   * total blocking time), judged by their medians. Anything else it broke fails it as it is.
   */
  readonly confirmable: boolean;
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
      document: medianOf(runs, (run) => run.bytes.document),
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
  readonly limit: number;
  readonly unit: string;
  readonly direction: "over" | "below";
}

function over(name: string, limit: number, unit = ""): Limit {
  return { name, limit, unit, direction: "over" };
}

function below(name: string, limit: number): Limit {
  return { name, limit, unit: "", direction: "below" };
}

/** A limit a value keeps only when it is a finite number on the right side of it. */
function breaks({ limit, direction }: Limit, value: number): boolean {
  if (!Number.isFinite(value)) return true;
  return direction === "over" ? value > limit : value < limit;
}

function describeBroken({ name, limit, unit, direction }: Limit, value: number): string {
  const measured = name === "" ? `${plain(value)}${unit}` : `${name} ${plain(value)}${unit}`;
  return Number.isFinite(value)
    ? `${measured} is ${direction} the budget of ${plain(limit)}${unit}`
    : `${measured} is not a finite number`;
}

/** What a run measured of a limit that every run must keep. */
interface PerRun {
  readonly limit: Limit;
  readonly value: (run: RunSummary) => number;
}

/**
 * The limits that do not depend on the machine's speed, which every run must keep: what a page
 * costs in bytes and requests, and the scores of its accessibility, best practices and SEO.
 */
function perRunLimits(budget: Budget, excluded: readonly string[]): PerRun[] {
  const scored = (category: CategoryId): PerRun => ({
    limit: below(`${CATEGORY_NAMES[category]} score`, budget.scores[category] * 100),
    value: (run) => scoreOf(run, category, excluded) * 100,
  });
  return [
    scored("accessibility"),
    scored("best-practices"),
    scored("seo"),
    {
      limit: over("JavaScript", budget.javascriptBytes, " bytes"),
      value: (run) => run.bytes.javascript,
    },
    { limit: over("CSS", budget.cssBytes, " bytes"), value: (run) => run.bytes.css },
    { limit: over("fonts", budget.fontBytes, " bytes"), value: (run) => run.bytes.font },
    { limit: over("images", budget.imageBytes, " bytes"), value: (run) => run.bytes.image },
    {
      limit: over("documents", budget.documentBytes, " bytes"),
      value: (run) => run.bytes.document,
    },
    { limit: over("", budget.requestCount, " requests"), value: (run) => run.requestCount },
  ];
}

/** Which runs, from 1, as a list: "in run 2", "in runs 1, 3", or "in every run". */
function whichRuns(numbers: readonly number[], total: number): string {
  if (numbers.length === total) return "in every run";
  return numbers.length === 1 ? `in run ${String(numbers[0])}` : `in runs ${numbers.join(", ")}`;
}

/** The worst of the values that break a limit: the most for a ceiling, the least for a floor. */
function worstOf(limit: Limit, values: readonly number[]): number {
  const strange = values.find((value) => !Number.isFinite(value));
  if (strange !== undefined) return strange;
  return limit.direction === "over" ? Math.max(...values) : Math.min(...values);
}

function perRunViolations(
  runs: readonly RunSummary[],
  budget: Budget,
  excluded: readonly string[],
): string[] {
  return perRunLimits(budget, excluded).flatMap(({ limit, value }) => {
    const broken = runs
      .map((run, index) => ({ number: index + 1, measured: value(run) }))
      .filter(({ measured }) => breaks(limit, measured));
    if (broken.length === 0) return [];
    const worst = worstOf(
      limit,
      broken.map(({ measured }) => measured),
    );
    const numbers = broken.map(({ number }) => number);
    return [`${describeBroken(limit, worst)} ${whichRuns(numbers, runs.length)}`];
  });
}

/** The layout shift, judged by its median, which a second measurement is not asked for. */
function shiftViolations(medians: Medians, budget: Budget): string[] {
  const limit = over("cumulative layout shift", budget.cumulativeLayoutShift);
  const value = medians.metrics.cumulativeLayoutShift;
  return breaks(limit, value) ? [describeBroken(limit, value)] : [];
}

/** The times, judged by their medians: what a second measurement may be asked for. */
function timingViolations(medians: Medians, budget: Budget): string[] {
  const { metrics } = medians;
  const judged: [Limit, number][] = [
    [below("performance score", budget.scores.performance * 100), medians.scores.performance * 100],
    [
      over("largest contentful paint", budget.largestContentfulPaintMs, " ms"),
      metrics.largestContentfulPaintMs,
    ],
    [over("total blocking time", budget.totalBlockingTimeMs, " ms"), metrics.totalBlockingTimeMs],
  ];
  return judged
    .filter(([limit, value]) => breaks(limit, value))
    .map(([limit, value]) => describeBroken(limit, value));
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
 * Judges a page by its runs. What does not depend on the machine's speed is judged in every run, so
 * a single run that breaks it fails the page: a request to another host, an address other than the
 * one asked for, the scores of accessibility, best practices and SEO, the bytes and the requests,
 * and too few or too many runs or an exclusion that excludes nothing. The layout shift is judged by
 * its median, and the times a busy machine stretches (the performance score, the largest
 * contentful paint, the total blocking time) by theirs: a page that broke only those may be
 * measured again (`confirmable`).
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
    if (!endedWhereAsked(url, expectedUrl)) {
      problems.push(`the page ended at ${url}, not at ${expectedUrl}`);
    }
  }
  for (const audit of unusedExclusions(runs, excludedAudits)) {
    problems.push(`the exclusion of "${audit}" is unused, as the audit passes in every run`);
  }
  problems.push(...perRunViolations(runs, budget, excludedAudits));
  problems.push(...shiftViolations(medians, budget));
  const timing = timingViolations(medians, budget);
  const confirmable = problems.length === 0 && timing.length > 0;
  return {
    page,
    medians,
    runs,
    violations: [...problems, ...timing].map((problem) => `${page}: ${problem}`),
    confirmable,
  };
}
