import { describe, expect, it } from "vitest";
import { makeReport } from "./report-fixtures.ts";
import { LighthouseRunError, refuseFailedRun, scoreWithout, summarise } from "./summary.ts";

describe("the summary of a Lighthouse report", () => {
  it("holds the four scores, the three metrics, the bytes by kind, the request count and the requests", () => {
    const report = makeReport({
      url: "http://127.0.0.1:4000/identity/",
      requests: ["http://127.0.0.1:4000/identity/", "http://127.0.0.1:4000/assets/site.css"],
      bytes: { script: 51_000, stylesheet: 31_000, font: 7, image: 9, document: 23_456 },
      requestCount: 12,
      audits: {
        "largest-contentful-paint": { numericValue: 1234.5 },
        "total-blocking-time": { numericValue: 77 },
        "cumulative-layout-shift": { numericValue: 0.015 },
      },
      mainThreadMs: 1234,
    });
    const { weighted, ...summary } = summarise(report);
    expect(Object.keys(weighted)).toEqual([
      "performance",
      "accessibility",
      "best-practices",
      "seo",
    ]);
    expect(summary).toEqual({
      url: "http://127.0.0.1:4000/identity/",
      benchmarkIndex: 2000,
      mainThreadMs: 1234,
      scores: { performance: 1, accessibility: 1, "best-practices": 1, seo: 1 },
      metrics: {
        largestContentfulPaintMs: 1234.5,
        totalBlockingTimeMs: 77,
        cumulativeLayoutShift: 0.015,
      },
      bytes: { javascript: 51_000, css: 31_000, font: 7, image: 9, document: 23_456 },
      requestCount: 12,
      requestUrls: ["http://127.0.0.1:4000/identity/", "http://127.0.0.1:4000/assets/site.css"],
    });
  });

  it("keeps each audit's weight and score by category, so a score can be worked out without an audit", () => {
    const report = makeReport({ audits: { "robots-txt": { score: 0 } } });
    expect(summarise(report).weighted.seo).toEqual([
      { id: "is-crawlable", weight: 4, score: 1 },
      { id: "document-title", weight: 1, score: 1 },
      { id: "meta-description", weight: 1, score: 1 },
      { id: "robots-txt", weight: 1, score: 0 },
    ]);
  });

  it("leaves out an audit that is not applicable, manual or informative, which Lighthouse leaves out of the score", () => {
    const report = makeReport({
      audits: {
        "image-alt": { score: null, scoreDisplayMode: "notApplicable" },
        "color-contrast": { score: null, scoreDisplayMode: "manual" },
        "errors-in-console": { score: 0.5, scoreDisplayMode: "informative" },
      },
    });
    const { weighted } = summarise(report);
    expect(weighted.accessibility).toEqual([]);
    expect(weighted["best-practices"]).toEqual([{ id: "uses-https", weight: 1, score: 1 }]);
  });

  it("leaves out an audit of weight 0, which does not count towards the score, even when it fails", () => {
    const report = makeReport({ audits: { "uses-https": { score: 0 } } });
    const practices = report.categories["best-practices"];
    if (practices === undefined) throw new Error("fixture");
    const refs = practices.auditRefs.map((ref) =>
      ref.id === "uses-https" ? { ...ref, weight: 0 } : ref,
    );
    const { weighted } = summarise({
      ...report,
      categories: { ...report.categories, "best-practices": { ...practices, auditRefs: refs } },
    });
    expect(weighted["best-practices"]).toEqual([{ id: "errors-in-console", weight: 1, score: 1 }]);
  });

  it.each([
    ["largest-contentful-paint", 'The report has no audit "largest-contentful-paint"'],
    ["total-blocking-time", 'The report has no audit "total-blocking-time"'],
    ["cumulative-layout-shift", 'The report has no audit "cumulative-layout-shift"'],
    ["resource-summary", 'The report has no audit "resource-summary"'],
    ["network-requests", 'The report has no audit "network-requests"'],
    ["mainthread-work-breakdown", 'The report has no audit "mainthread-work-breakdown"'],
  ])("refuses a report without the audit %s", (id, message) => {
    expect(() => summarise(makeReport({ audits: { [id]: null } }))).toThrow(message);
  });

  it("refuses a report whose metric has no value", () => {
    const report = makeReport();
    const audit = report.audits["total-blocking-time"];
    if (audit === undefined) throw new Error("fixture");
    const without = { score: audit.score, scoreDisplayMode: audit.scoreDisplayMode };
    expect(() =>
      summarise({ ...report, audits: { ...report.audits, "total-blocking-time": without } }),
    ).toThrow('The audit "total-blocking-time" has no value');
  });

  it.each([
    ["largest-contentful-paint", Number.NaN, "NaN"],
    ["total-blocking-time", Number.POSITIVE_INFINITY, "Infinity"],
    ["cumulative-layout-shift", Number.NEGATIVE_INFINITY, "-Infinity"],
    ["mainthread-work-breakdown", Number.NaN, "NaN"],
  ])("refuses a report whose %s is not a finite number (%d)", (id, value, shown) => {
    expect(() => summarise(makeReport({ audits: { [id]: { numericValue: value } } }))).toThrow(
      `The audit "${id}" has no finite value: ${shown}`,
    );
  });

  it.each([
    [
      "script",
      "transferSize",
      undefined,
      'The "script" item of "resource-summary" has no finite transferSize: undefined',
    ],
    [
      "stylesheet",
      "transferSize",
      "12",
      'The "stylesheet" item of "resource-summary" has no finite transferSize: "12"',
    ],
    [
      "font",
      "transferSize",
      Number.NaN,
      'The "font" item of "resource-summary" has no finite transferSize: NaN',
    ],
    [
      "image",
      "transferSize",
      null,
      'The "image" item of "resource-summary" has no finite transferSize: null',
    ],
    [
      "total",
      "requestCount",
      undefined,
      'The "total" item of "resource-summary" has no finite requestCount: undefined',
    ],
  ])(
    "refuses a report whose %s %s is %j, which is no count of bytes or requests",
    (kind, field, value, message) => {
      const report = makeReport();
      const summary = report.audits["resource-summary"];
      const items = (summary?.details?.items ?? []).map((item) =>
        item.resourceType === kind ? { ...item, [field]: value } : item,
      );
      expect(() =>
        summarise({
          ...report,
          audits: {
            ...report.audits,
            "resource-summary": { ...summary, details: { items } },
          } as never,
        }),
      ).toThrow(message);
    },
  );

  it.each([
    [Number.NaN, "NaN"],
    [1.5, "1.5"],
    [-0.1, "-0.1"],
  ])("refuses a category whose score is not between 0 and 1 (%d)", (score, shown) => {
    const report = makeReport();
    const seo = report.categories.seo;
    if (seo === undefined) throw new Error("fixture");
    expect(() =>
      summarise({ ...report, categories: { ...report.categories, seo: { ...seo, score } } }),
    ).toThrow(`The category "seo" has no score between 0 and 1: ${shown}`);
  });

  it("refuses a report whose benchmark index is not a finite number", () => {
    expect(() => summarise(makeReport({ benchmarkIndex: Number.NaN }))).toThrow(
      "The report's benchmark index is not a finite number: NaN",
    );
  });

  it("refuses a weighted audit whose score is not a finite number", () => {
    const report = makeReport({ audits: { "image-alt": { score: Number.NaN } } });
    expect(() => summarise(report)).toThrow(
      'The audit "image-alt" has no score between 0 and 1: NaN',
    );
  });

  it("refuses a report whose resource summary lacks a kind of resource", () => {
    const report = makeReport();
    const summary = report.audits["resource-summary"];
    expect(() =>
      summarise({
        ...report,
        audits: {
          ...report.audits,
          "resource-summary": { ...summary, details: { items: [] } } as never,
        },
      }),
    ).toThrow('The audit "resource-summary" has no item for "script"');
  });

  it("refuses a report that ended in an error, with its code and message", () => {
    expect(() =>
      summarise({
        ...makeReport(),
        runtimeError: { code: "ERRORED_DOCUMENT_REQUEST", message: "Status code: 404" },
      }),
    ).toThrow("Lighthouse failed with ERRORED_DOCUMENT_REQUEST: Status code: 404");
  });

  it("refuses a category without a score", () => {
    const report = makeReport();
    const seo = report.categories.seo;
    if (seo === undefined) throw new Error("fixture");
    expect(() =>
      summarise({ ...report, categories: { ...report.categories, seo: { ...seo, score: null } } }),
    ).toThrow('The category "seo" has no score');
  });

  it("refuses a report that lacks a category", () => {
    const rest = Object.fromEntries(
      Object.entries(makeReport().categories).filter(([category]) => category !== "seo"),
    );
    expect(() => summarise({ ...makeReport(), categories: rest })).toThrow(
      'The report has no category "seo"',
    );
  });
});

describe("the summary of an audit that failed to run", () => {
  it("refuses a weighted audit that ended in an error, with its message", () => {
    const report = makeReport({
      audits: {
        "image-alt": { score: null, scoreDisplayMode: "error", errorMessage: "Timed out" },
      },
    });
    expect(() => summarise(report)).toThrow('The audit "image-alt" ended in an error: Timed out');
  });
});

describe("the score without audits", () => {
  const audits = [
    { id: "a", weight: 3, score: 1 },
    { id: "b", weight: 1, score: 0 },
    { id: "c", weight: 2, score: 0.5 },
  ];

  it("is the mean of the others by their weights", () => {
    expect(scoreWithout(audits, ["b"])).toBeCloseTo(4 / 5);
    expect(scoreWithout(audits, [])).toBeCloseTo(4 / 6);
  });

  it("is refused when nothing is left to score", () => {
    expect(() => scoreWithout(audits, ["a", "b", "c"])).toThrow(
      "Every audit of the category is excluded",
    );
  });
});

describe("a run that did not measure the page asked for", () => {
  const URL_ASKED = "http://127.0.0.1:4000/page/";

  it("is refused with Lighthouse's own error first, whatever else is wrong with it", () => {
    const report = {
      ...makeReport({ url: "chrome-error://chromewebdata/" }),
      runtimeError: { code: "ERRORED_DOCUMENT_REQUEST", message: "Status code: 500" },
    };
    expect(() => {
      refuseFailedRun(report, URL_ASKED);
    }).toThrow(new LighthouseRunError("ERRORED_DOCUMENT_REQUEST", "Status code: 500"));
  });

  it("is refused naming where it ended, when the page went to another address (the browser's error page for a host it may not reach)", () => {
    expect(() => {
      refuseFailedRun(makeReport({ url: "chrome-error://chromewebdata/" }), URL_ASKED);
    }).toThrow(
      "The page ended at chrome-error://chromewebdata/, not at http://127.0.0.1:4000/page/, so nothing of it was measured",
    );
  });

  it("is let through when it ended where it was asked for", () => {
    expect(() => {
      refuseFailedRun(makeReport({ url: URL_ASKED }), URL_ASKED);
    }).not.toThrow();
  });

  it("is let through when the page took the code out of its own address, and only the code", () => {
    const asked = `${URL_ASKED}?code=${"Q".repeat(43)}`;
    expect(() => {
      refuseFailedRun(makeReport({ url: URL_ASKED }), asked);
    }).not.toThrow();
    for (const ended of [
      "http://127.0.0.1:4000/other/",
      `${URL_ASKED}?code=another`,
      "http://127.0.0.1:4001/page/",
    ]) {
      expect(() => {
        refuseFailedRun(makeReport({ url: ended }), asked);
      }, ended).toThrow("so nothing of it was measured");
    }
    expect(() => {
      refuseFailedRun(makeReport({ url: URL_ASKED }), `${URL_ASKED}?idg-layout=bento`);
    }).toThrow("so nothing of it was measured");
  });
});
