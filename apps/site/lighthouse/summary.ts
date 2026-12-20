/** Lighthouse's own report that a run failed, with the code it gives. */
export class LighthouseRunError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`Lighthouse failed with ${code}: ${message}`);
    this.code = code;
  }
}

/** The four categories whose scores the budgets bound, in the order they are reported. */
export const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"] as const;

export type CategoryId = (typeof CATEGORIES)[number];

/** One audit of a Lighthouse report, as far as the budget check reads it. */
export interface ReportAudit {
  readonly score: number | null;
  readonly scoreDisplayMode: string;
  readonly numericValue?: number;
  readonly errorMessage?: string;
  readonly explanation?: string;
  readonly details?: { readonly items?: readonly Readonly<Record<string, unknown>>[] };
}

/** A Lighthouse report cut to the parts the budget check reads. */
export interface LighthouseReport {
  readonly finalDisplayedUrl: string;
  readonly runtimeError?: { readonly code: string; readonly message: string };
  readonly categories: Readonly<
    Record<
      string,
      {
        readonly score: number | null;
        readonly auditRefs: readonly { readonly id: string; readonly weight: number }[];
      }
    >
  >;
  readonly audits: Readonly<Record<string, ReportAudit>>;
  readonly environment: { readonly benchmarkIndex: number };
}

/** An audit that counts towards a category's score, with the weight it counts by. */
export interface WeightedAudit {
  readonly id: string;
  readonly weight: number;
  readonly score: number;
}

/** What one run measured: everything the budgets are checked against, and nothing else. */
export interface RunSummary {
  /** The address the page was at when it was measured, after any redirect. */
  readonly url: string;
  /** Lighthouse's own measure of the machine's speed, which follows it only loosely. */
  readonly benchmarkIndex: number;
  /**
   * The main thread's work in the load, in milliseconds on the slowed-down CPU: on the calibration
   * page, whose work is fixed, it is how fast the machine ran (see `calibration.ts`).
   */
  readonly mainThreadMs: number;
  readonly scores: Readonly<Record<CategoryId, number>>;
  readonly metrics: {
    readonly largestContentfulPaintMs: number;
    readonly totalBlockingTimeMs: number;
    readonly cumulativeLayoutShift: number;
  };
  /** Bytes transferred, by the kind of resource. */
  readonly bytes: {
    readonly javascript: number;
    readonly css: number;
    readonly font: number;
    readonly image: number;
    /** The page's HTML documents: its own, and its frames'. */
    readonly document: number;
  };
  readonly requestCount: number;
  /** The address of every request the page made. */
  readonly requestUrls: readonly string[];
  /** The audits each score is the weighted mean of, so a score can be worked out without some. */
  readonly weighted: Readonly<Record<CategoryId, readonly WeightedAudit[]>>;
}

/** Audits Lighthouse leaves out of a score: it has nothing to say about them. */
const UNSCORED_MODES: ReadonlySet<string> = new Set(["notApplicable", "manual", "informative"]);

/** The weighted mean of the audits that are left once the named ones are taken out. */
export function scoreWithout(
  audits: readonly WeightedAudit[],
  excluded: readonly string[],
): number {
  const kept = audits.filter(({ id }) => !excluded.includes(id));
  const total = kept.reduce((sum, { weight }) => sum + weight, 0);
  if (total === 0) throw new Error("Every audit of the category is excluded");
  return kept.reduce((sum, { weight, score }) => sum + weight * score, 0) / total;
}

function audit(report: LighthouseReport, id: string): ReportAudit {
  const found = report.audits[id];
  if (found === undefined) throw new Error(`The report has no audit "${id}"`);
  return found;
}

/** How a value that is not a number is shown in an error: a string in quotes, as it was. */
function shown(value: unknown): string {
  if (typeof value === "number" || value === undefined) return String(value);
  return JSON.stringify(value);
}

function numericValue(report: LighthouseReport, id: string): number {
  const { numericValue: value } = audit(report, id);
  if (value === undefined) throw new Error(`The audit "${id}" has no value`);
  if (!Number.isFinite(value))
    throw new Error(`The audit "${id}" has no finite value: ${shown(value)}`);
  return value;
}

/** A score Lighthouse gives, which is a number from 0 to 1 or the run is refused. */
function checkedScore(score: number, what: string): number {
  if (!(Number.isFinite(score) && score >= 0 && score <= 1)) {
    throw new Error(`${what} has no score between 0 and 1: ${shown(score)}`);
  }
  return score;
}

function items(report: LighthouseReport, id: string): readonly Readonly<Record<string, unknown>>[] {
  return audit(report, id).details?.items ?? [];
}

function resourceItem(report: LighthouseReport, kind: string): Readonly<Record<string, unknown>> {
  const found = items(report, "resource-summary").find((item) => item.resourceType === kind);
  if (found === undefined)
    throw new Error(`The audit "resource-summary" has no item for "${kind}"`);
  return found;
}

/** A count of the resource summary: bytes or requests, a finite number as Lighthouse writes it. */
function counted(report: LighthouseReport, kind: string, field: string): number {
  const value = resourceItem(report, kind)[field];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(
      `The "${kind}" item of "resource-summary" has no finite ${field}: ${shown(value)}`,
    );
  }
  return value;
}

function transferred(report: LighthouseReport, kind: string): number {
  return counted(report, kind, "transferSize");
}

export function weightedAudits(report: LighthouseReport, category: string): WeightedAudit[] {
  const found = report.categories[category];
  if (found === undefined) throw new Error(`The report has no category "${category}"`);
  if (found.score === null) throw new Error(`The category "${category}" has no score`);
  return found.auditRefs.flatMap(({ id, weight }) => {
    const { score, scoreDisplayMode, errorMessage } = audit(report, id);
    if (scoreDisplayMode === "error") {
      throw new Error(`The audit "${id}" ended in an error: ${errorMessage ?? "no message"}`);
    }
    return weight === 0 || UNSCORED_MODES.has(scoreDisplayMode) || score === null
      ? []
      : [{ id, weight, score: checkedScore(score, `The audit "${id}"`) }];
  });
}

/**
 * Whether a page asked for at `asked` ended there: at the same address, or at it without its query
 * when the query is a link's code alone, which a page takes out of its address as it starts (the
 * address confirmation), without a redirect.
 */
export function endedWhereAsked(ended: string, asked: string): boolean {
  return ended === asked || ended === withoutCode(asked);
}

function withoutCode(url: string): string | undefined {
  const address = new URL(url);
  const names = [...address.searchParams.keys()];
  if (names.length !== 1 || names[0] !== "code") return undefined;
  address.search = "";
  return address.href;
}

/**
 * Refuses a run that did not measure the page asked for, with its real cause, before anything else
 * is read of it: Lighthouse's own error, or an end at another address (a redirect, or the browser's
 * error page for a host it may not reach), where every audit fails for want of the page.
 */
export function refuseFailedRun(report: LighthouseReport, url: string): void {
  if (report.runtimeError !== undefined) {
    throw new LighthouseRunError(report.runtimeError.code, report.runtimeError.message);
  }
  if (!endedWhereAsked(report.finalDisplayedUrl, url)) {
    throw new Error(
      `The page ended at ${report.finalDisplayedUrl}, not at ${url}, so nothing of it was measured`,
    );
  }
}

/**
 * What a report holds that the budgets bound. A report that ended in an error, or lacks anything
 * they bound, is refused with what is missing, so a page is never passed for a measurement that
 * did not happen.
 */
export function summarise(report: LighthouseReport): RunSummary {
  if (report.runtimeError !== undefined) {
    const { code, message } = report.runtimeError;
    throw new LighthouseRunError(code, message);
  }
  const weighted = Object.fromEntries(
    CATEGORIES.map((category) => [category, weightedAudits(report, category)]),
  ) as Record<CategoryId, WeightedAudit[]>;
  const scores = Object.fromEntries(
    CATEGORIES.map((category) => [
      category,
      checkedScore(report.categories[category]?.score ?? Number.NaN, `The category "${category}"`),
    ]),
  ) as Record<CategoryId, number>;
  const { benchmarkIndex } = report.environment;
  if (!Number.isFinite(benchmarkIndex)) {
    throw new Error(
      `The report's benchmark index is not a finite number: ${shown(benchmarkIndex)}`,
    );
  }
  return {
    url: report.finalDisplayedUrl,
    benchmarkIndex,
    mainThreadMs: numericValue(report, "mainthread-work-breakdown"),
    scores,
    metrics: {
      largestContentfulPaintMs: numericValue(report, "largest-contentful-paint"),
      totalBlockingTimeMs: numericValue(report, "total-blocking-time"),
      cumulativeLayoutShift: numericValue(report, "cumulative-layout-shift"),
    },
    bytes: {
      javascript: transferred(report, "script"),
      css: transferred(report, "stylesheet"),
      font: transferred(report, "font"),
      image: transferred(report, "image"),
      document: transferred(report, "document"),
    },
    requestCount: counted(report, "total", "requestCount"),
    requestUrls: items(report, "network-requests").map((item) => String(item.url)),
    weighted,
  };
}
