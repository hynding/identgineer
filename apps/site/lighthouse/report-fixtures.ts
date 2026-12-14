import type { LighthouseReport, ReportAudit } from "./summary.ts";

type AuditOverrides = Readonly<Record<string, Partial<ReportAudit> | null>>;

interface ReportOptions {
  readonly url?: string;
  readonly audits?: AuditOverrides;
  readonly requests?: readonly string[];
  readonly bytes?: Readonly<Record<string, number>>;
  readonly requestCount?: number;
  readonly benchmarkIndex?: number;
  readonly mainThreadMs?: number;
}

/** The audits of each category in a report of a page that passes everything, with their weights. */
const REFS: Readonly<Record<string, readonly (readonly [string, number])[]>> = {
  performance: [
    ["first-contentful-paint", 10],
    ["largest-contentful-paint", 25],
    ["total-blocking-time", 30],
    ["cumulative-layout-shift", 25],
    ["speed-index", 10],
  ],
  accessibility: [
    ["color-contrast", 7],
    ["image-alt", 10],
  ],
  "best-practices": [
    ["errors-in-console", 1],
    ["uses-https", 1],
  ],
  seo: [
    ["is-crawlable", 4],
    ["document-title", 1],
    ["meta-description", 1],
    ["robots-txt", 1],
  ],
};

/** A report as Lighthouse writes it, cut to what the budget check reads: a page that passes. */
export function makeReport(options: ReportOptions = {}): LighthouseReport {
  const url = options.url ?? "http://127.0.0.1:4000/";
  const audits: Record<string, ReportAudit> = {};
  for (const refs of Object.values(REFS)) {
    for (const [id] of refs) audits[id] = { score: 1, scoreDisplayMode: "numeric" };
  }
  audits["largest-contentful-paint"] = {
    score: 1,
    scoreDisplayMode: "numeric",
    numericValue: 1400,
  };
  audits["total-blocking-time"] = { score: 1, scoreDisplayMode: "numeric", numericValue: 100 };
  audits["cumulative-layout-shift"] = { score: 1, scoreDisplayMode: "numeric", numericValue: 0 };
  audits["mainthread-work-breakdown"] = {
    score: 1,
    scoreDisplayMode: "metricSavings",
    numericValue: options.mainThreadMs ?? 900,
  };
  const bytes = {
    script: 50_000,
    stylesheet: 20_000,
    font: 0,
    image: 0,
    document: 20_000,
    ...options.bytes,
  };
  audits["resource-summary"] = {
    score: null,
    scoreDisplayMode: "informative",
    details: {
      items: [
        { resourceType: "total", requestCount: options.requestCount ?? 6, transferSize: 90_000 },
        ...Object.entries(bytes).map(([resourceType, transferSize]) => ({
          resourceType,
          requestCount: 1,
          transferSize,
        })),
      ],
    },
  };
  audits["network-requests"] = {
    score: null,
    scoreDisplayMode: "informative",
    details: { items: (options.requests ?? [url]).map((requestUrl) => ({ url: requestUrl })) },
  };
  for (const [id, override] of Object.entries(options.audits ?? {})) {
    if (override === null) Reflect.deleteProperty(audits, id);
    else audits[id] = { ...audits[id], score: 1, scoreDisplayMode: "numeric", ...override };
  }
  const categories = Object.fromEntries(
    Object.entries(REFS).map(([id, refs]) => {
      const total = refs.reduce((sum, [, weight]) => sum + weight, 0);
      const earned = refs.reduce(
        (sum, [auditId, weight]) => sum + weight * (audits[auditId]?.score ?? 0),
        0,
      );
      return [
        id,
        {
          score: earned / total,
          auditRefs: refs.map(([auditId, weight]) => ({ id: auditId, weight })),
        },
      ];
    }),
  );
  return {
    finalDisplayedUrl: url,
    categories,
    audits,
    environment: { benchmarkIndex: options.benchmarkIndex ?? 2000 },
  };
}
