import { describe, expect, it } from "vitest";
import { RUNS, checkPage, median, type Budget } from "./evaluate.ts";
import { makeReport } from "./report-fixtures.ts";
import { summarise, type RunSummary } from "./summary.ts";

const ORIGIN = "http://127.0.0.1:4000";

const BUDGET: Budget = {
  scores: { performance: 0.95, accessibility: 0.95, "best-practices": 0.95, seo: 0.95 },
  largestContentfulPaintMs: 2000,
  totalBlockingTimeMs: 200,
  cumulativeLayoutShift: 0.02,
  javascriptBytes: 60_000,
  cssBytes: 40_000,
  fontBytes: 1_000,
  imageBytes: 1_000,
  documentBytes: 30_000,
  requestCount: 10,
};

function run(options: Parameters<typeof makeReport>[0] = {}): RunSummary {
  return summarise(makeReport({ url: `${ORIGIN}/page/`, ...options }));
}

function check(runs: readonly RunSummary[], excludedAudits: readonly string[] = []) {
  return checkPage({
    page: "/page/",
    expectedUrl: `${ORIGIN}/page/`,
    origins: [ORIGIN],
    runs,
    budget: BUDGET,
    excludedAudits,
  });
}

/** `count` runs of a page that is as it should be. */
function padding(count: number) {
  return Array.from({ length: count }, () => run());
}

/** The runs of a page that is as it should be. */
function five() {
  return Array.from({ length: RUNS }, () => run());
}

function blockedRun(score: number) {
  return run({ audits: { "total-blocking-time": { score } } });
}

describe("the median", () => {
  it.each([
    [[5, 1, 3], 3],
    [[7], 7],
    [[4, 1, 3, 2], 2.5],
    [[0.2, 0.9, 0.2], 0.2],
  ])("of %j is %d", (values, expected) => {
    expect(median(values)).toBe(expected);
  });

  it("of nothing is refused", () => {
    expect(() => median([])).toThrow("The median of no values is undefined");
  });
});

describe("a page within every budget", () => {
  it("has no violations, and the median of each measurement over its five runs", () => {
    const runs = [
      run({ audits: { "total-blocking-time": { numericValue: 100 } }, bytes: { script: 30_000 } }),
      run({ audits: { "total-blocking-time": { numericValue: 180 } }, bytes: { script: 50_000 } }),
      run({ audits: { "total-blocking-time": { numericValue: 120 } }, bytes: { script: 40_000 } }),
      run({ audits: { "total-blocking-time": { numericValue: 90 } }, bytes: { script: 20_000 } }),
      run({ audits: { "total-blocking-time": { numericValue: 400 } }, bytes: { script: 60_000 } }),
    ];
    const outcome = check(runs);
    expect(outcome.violations).toEqual([]);
    expect(outcome.medians.metrics.totalBlockingTimeMs).toBe(120);
    expect(outcome.medians.bytes.javascript).toBe(40_000);
    expect(outcome.medians.bytes.document).toBe(20_000);
    expect(outcome.medians.requestCount).toBe(6);
  });

  it("is judged by the median, not the mean: two runs far off change nothing (a mean of 0.6 would fail it)", () => {
    const outcome = check([
      blockedRun(0),
      blockedRun(1),
      blockedRun(0),
      blockedRun(1),
      blockedRun(1),
    ]);
    expect(outcome.violations).toEqual([]);
    expect(outcome.medians.scores.performance).toBe(1);
  });
});

describe("a page over a budget", () => {
  it("is refused naming the page, the measurement, its value and the budget", () => {
    const runs = Array.from({ length: RUNS }, () =>
      run({
        audits: {
          "largest-contentful-paint": { numericValue: 2500 },
          "total-blocking-time": { numericValue: 250 },
          "cumulative-layout-shift": { numericValue: 0.03 },
        },
        bytes: { script: 70_000, stylesheet: 45_000, font: 2_000, image: 3_000, document: 31_000 },
        requestCount: 12,
      }),
    );
    expect(check(runs).violations).toEqual([
      "/page/: JavaScript 70000 bytes is over the budget of 60000 bytes in every run",
      "/page/: CSS 45000 bytes is over the budget of 40000 bytes in every run",
      "/page/: fonts 2000 bytes is over the budget of 1000 bytes in every run",
      "/page/: images 3000 bytes is over the budget of 1000 bytes in every run",
      "/page/: documents 31000 bytes is over the budget of 30000 bytes in every run",
      "/page/: 12 requests is over the budget of 10 requests in every run",
      "/page/: cumulative layout shift 0.03 is over the budget of 0.02",
      "/page/: largest contentful paint 2500 ms is over the budget of 2000 ms",
      "/page/: total blocking time 250 ms is over the budget of 200 ms",
    ]);
  });

  it("is refused for a median score under the floor, in the category's own words", () => {
    const runs = [
      run({ audits: { "image-alt": { score: 0 } } }),
      run({ audits: { "image-alt": { score: 0 } } }),
      run({ audits: { "image-alt": { score: 0 } } }),
      run(),
      run(),
    ];
    expect(check(runs).violations).toEqual([
      "/page/: accessibility score 41.18 is below the budget of 95 in runs 1, 2, 3",
    ]);
  });

  it("is refused for each category, the three judged in every run first, then performance, judged by its median", () => {
    const failing = (id: string) => ({ [id]: { score: 0 } });
    const runs = Array.from({ length: RUNS }, () =>
      run({
        audits: {
          ...failing("speed-index"),
          ...failing("color-contrast"),
          ...failing("uses-https"),
          ...failing("meta-description"),
        },
      }),
    );
    expect(check(runs).violations).toEqual([
      "/page/: accessibility score 58.82 is below the budget of 95 in every run",
      "/page/: best practices score 50 is below the budget of 95 in every run",
      "/page/: SEO score 85.71 is below the budget of 95 in every run",
      "/page/: performance score 90 is below the budget of 95",
    ]);
  });

  it("is judged at the budget exactly: a score of 95 passes, one hair under fails", () => {
    const at = Array.from({ length: RUNS }, () =>
      run({ audits: { "speed-index": { score: 0.5 } } }),
    );
    const withScore = (score: number) =>
      at.map((summary) => ({ ...summary, scores: { ...summary.scores, performance: score } }));
    expect(check(withScore(0.95)).violations).toEqual([]);
    expect(check(withScore(0.9499)).violations).toEqual([
      "/page/: performance score 94.99 is below the budget of 95",
    ]);
  });
});

describe("a page that was measured wrongly", () => {
  it("is refused when fewer than five runs were taken", () => {
    expect(RUNS).toBe(5);
    expect(check([run(), run()]).violations).toEqual(["/page/: 2 runs were measured, not 5"]);
  });

  it("is refused when more than five runs were taken", () => {
    expect(check([...five(), run()]).violations).toEqual(["/page/: 6 runs were measured, not 5"]);
  });

  it("is refused for a request to anywhere but the local server, naming each address once", () => {
    const requests = [
      `${ORIGIN}/page/`,
      "https://fonts.example/inter.woff2",
      `${ORIGIN}.evil.example/x.js`,
      "http://127.0.0.1:4001/other.js",
    ];
    const runs = [...padding(RUNS - 2), run({ requests }), run({ requests })];
    expect(check(runs).violations).toEqual([
      "/page/: a request to https://fonts.example/inter.woff2 is not to a local server (http://127.0.0.1:4000)",
      "/page/: a request to http://127.0.0.1:4000.evil.example/x.js is not to a local server (http://127.0.0.1:4000)",
      "/page/: a request to http://127.0.0.1:4001/other.js is not to a local server (http://127.0.0.1:4000)",
    ]);
  });

  it("may ask the other local servers it is given, and no others", () => {
    const requests = [
      `${ORIGIN}/page/`,
      "http://127.0.0.1:4001/api/auth/refresh",
      "http://127.0.0.1:4002/x",
    ];
    const outcome = checkPage({
      page: "/page/",
      expectedUrl: `${ORIGIN}/page/`,
      origins: [ORIGIN, "http://127.0.0.1:4001"],
      runs: Array.from({ length: RUNS }, () => run({ requests })),
      budget: BUDGET,
      excludedAudits: [],
    });
    expect(outcome.violations).toEqual([
      "/page/: a request to http://127.0.0.1:4002/x is not to a local server (http://127.0.0.1:4000, http://127.0.0.1:4001)",
    ]);
  });

  it.each(Array.from({ length: RUNS }, (_, index) => index))(
    "is refused when it ended at another address than the one asked for, in any run (run index %d)",
    (index) => {
      const runs = five();
      runs[index] = run({ url: `${ORIGIN}/elsewhere/` });
      const outcome = check(runs);
      expect(outcome.violations).toEqual([
        "/page/: the page ended at http://127.0.0.1:4000/elsewhere/, not at http://127.0.0.1:4000/page/",
      ]);
      expect(outcome.confirmable).toBe(false);
    },
  );

  it("is let through when the page took the code it was asked with out of its address", () => {
    const outcome = checkPage({
      page: "/page/",
      expectedUrl: `${ORIGIN}/page/?code=${"Q".repeat(43)}`,
      origins: [ORIGIN],
      runs: five(),
      budget: BUDGET,
      excludedAudits: [],
    });
    expect(outcome.violations).toEqual([]);
  });

  it.each(Array.from({ length: RUNS }, (_, index) => index))(
    "is refused for a request to another host in any one run (run index %d), and that is never measured again",
    (index) => {
      const runs = five();
      runs[index] = run({ requests: [`${ORIGIN}/page/`, "https://fonts.example/a.woff2"] });
      const outcome = check(runs);
      expect(outcome.violations).toEqual([
        "/page/: a request to https://fonts.example/a.woff2 is not to a local server (http://127.0.0.1:4000)",
      ]);
      expect(outcome.confirmable).toBe(false);
    },
  );
});

describe("an excluded audit", () => {
  const failingRuns = () =>
    Array.from({ length: RUNS }, () => run({ audits: { "is-crawlable": { score: 0 } } }));

  it("fails a page that does not exclude it, and not one that does, without lowering the floor", () => {
    expect(check(failingRuns()).violations).toEqual([
      "/page/: SEO score 42.86 is below the budget of 95 in every run",
    ]);
    const outcome = check(failingRuns(), ["is-crawlable"]);
    expect(outcome.violations).toEqual([]);
    expect(outcome.medians.scores.seo).toBe(1);
  });

  it("is refused as unused when the audit passes in every run", () => {
    expect(check(five(), ["is-crawlable"]).violations).toEqual([
      '/page/: the exclusion of "is-crawlable" is unused, as the audit passes in every run',
    ]);
  });

  it("is refused as unused when the report has no such audit", () => {
    expect(check(five(), ["no-such-audit"]).violations).toEqual([
      '/page/: the exclusion of "no-such-audit" is unused, as the audit passes in every run',
    ]);
  });

  it("is used when the audit fails in only one run", () => {
    const runs = [run({ audits: { "is-crawlable": { score: 0 } } }), ...padding(RUNS - 1)];
    expect(check(runs, ["is-crawlable"]).violations).toEqual([]);
  });

  it("takes only that audit out of the score: another failing audit still counts", () => {
    const runs = Array.from({ length: RUNS }, () =>
      run({ audits: { "is-crawlable": { score: 0 }, "meta-description": { score: 0 } } }),
    );
    expect(check(runs, ["is-crawlable"]).violations).toEqual([
      "/page/: SEO score 66.67 is below the budget of 95 in every run",
    ]);
  });
});

describe("what a page is judged by", () => {
  const withTimes = (lcp: number, tbt: number) =>
    run({
      audits: {
        "largest-contentful-paint": { numericValue: lcp },
        "total-blocking-time": { numericValue: tbt },
      },
    });

  it("is the median for the largest contentful paint and the blocking time, neither the least nor the most of the runs", () => {
    const runs = [
      withTimes(3000, 50),
      withTimes(1000, 500),
      withTimes(3000, 500),
      withTimes(1000, 50),
      withTimes(2500, 300),
    ];
    const outcome = check(runs);
    expect(outcome.medians.metrics.largestContentfulPaintMs).toBe(2500);
    expect(outcome.medians.metrics.totalBlockingTimeMs).toBe(300);
    expect(outcome.violations).toEqual([
      "/page/: largest contentful paint 2500 ms is over the budget of 2000 ms",
      "/page/: total blocking time 300 ms is over the budget of 200 ms",
    ]);
    expect(outcome.confirmable).toBe(true);
  });

  it("is the median for the layout shift, which a second measurement is not asked for", () => {
    const shifted = (value: number) =>
      run({ audits: { "cumulative-layout-shift": { numericValue: value } } });
    const runs = [shifted(0.5), shifted(0), shifted(0.03), shifted(0.03), shifted(0)];
    const outcome = check(runs);
    expect(outcome.medians.metrics.cumulativeLayoutShift).toBe(0.03);
    expect(outcome.violations).toEqual([
      "/page/: cumulative layout shift 0.03 is over the budget of 0.02",
    ]);
    expect(outcome.confirmable).toBe(false);
    expect(check([shifted(0.5), shifted(0.5), ...padding(3)]).violations).toEqual([]);
  });

  it("is the median for the benchmark index, which is recorded and bounds nothing", () => {
    const runs = [1000, 3000, 2000, 1500, 2500].map((benchmarkIndex) => run({ benchmarkIndex }));
    expect(check(runs).medians.benchmarkIndex).toBe(2000);
  });

  it.each([
    [
      "script",
      70_000,
      "/page/: JavaScript 70000 bytes is over the budget of 60000 bytes in runs 3, 4",
    ],
    [
      "stylesheet",
      41_000,
      "/page/: CSS 41000 bytes is over the budget of 40000 bytes in runs 3, 4",
    ],
    ["font", 1_001, "/page/: fonts 1001 bytes is over the budget of 1000 bytes in run 4"],
    ["image", 5_000, "/page/: images 5000 bytes is over the budget of 1000 bytes in runs 3, 4"],
    [
      "document",
      30_001,
      "/page/: documents 30001 bytes is over the budget of 30000 bytes in run 4",
    ],
  ])(
    "is every run for the %s bytes: one run over is enough to fail, with the most it measured",
    (kind, value, message) => {
      const runs = [
        ...padding(2),
        run({ bytes: { [kind]: value - 1 } }),
        run({ bytes: { [kind]: value } }),
        run(),
      ];
      const outcome = check(runs);
      expect(outcome.violations).toEqual([message]);
      expect(outcome.confirmable).toBe(false);
    },
  );

  it("is every run for the request count", () => {
    const runs = [run({ requestCount: 11 }), ...padding(RUNS - 1)];
    const outcome = check(runs);
    expect(outcome.violations).toEqual([
      "/page/: 11 requests is over the budget of 10 requests in run 1",
    ]);
    expect(outcome.confirmable).toBe(false);
  });

  it.each([
    ["accessibility", "color-contrast", "accessibility score 58.82"],
    ["best practices", "uses-https", "best practices score 50"],
    ["SEO", "meta-description", "SEO score 85.71"],
  ])("is every run for the %s score: one run under the floor fails the page", (_, audit, said) => {
    const runs = [...padding(RUNS - 1), run({ audits: { [audit]: { score: 0 } } })];
    const outcome = check(runs);
    expect(outcome.violations).toEqual([`/page/: ${said} is below the budget of 95 in run 5`]);
    expect(outcome.confirmable).toBe(false);
  });

  it("works the score of every run out without the excluded audits", () => {
    const runs = [...padding(RUNS - 1), run({ audits: { "is-crawlable": { score: 0 } } })];
    expect(check(runs, ["is-crawlable"]).violations).toEqual([]);
    expect(check(runs).violations).toEqual([
      "/page/: SEO score 42.86 is below the budget of 95 in run 5",
    ]);
  });

  it("asks for a second measurement only when the page broke nothing but the times: its performance score, largest contentful paint or blocking time", () => {
    const slow = Array.from({ length: RUNS }, () => withTimes(1000, 900));
    expect(check(slow).confirmable).toBe(true);
    const slowAndHeavy = Array.from({ length: RUNS }, () =>
      run({ audits: { "total-blocking-time": { numericValue: 900 } }, requestCount: 11 }),
    );
    expect(check(slowAndHeavy).confirmable).toBe(false);
    expect(check(five()).confirmable).toBe(false);
  });

  it("refuses a value that is not a finite number, whichever it is, as no measurement", () => {
    const runs = five().map((summary) => ({
      ...summary,
      metrics: { ...summary.metrics, totalBlockingTimeMs: Number.NaN },
      bytes: { ...summary.bytes, css: Number.POSITIVE_INFINITY },
    }));
    const outcome = check(runs);
    expect(outcome.violations).toEqual([
      "/page/: CSS Infinity bytes is not a finite number in every run",
      "/page/: total blocking time NaN ms is not a finite number",
    ]);
    expect(outcome.confirmable).toBe(false);
  });
});
