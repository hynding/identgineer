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
  it("has no violations, and the median of each measurement over its three runs", () => {
    const runs = [
      run({ audits: { "total-blocking-time": { numericValue: 100 } }, bytes: { script: 30_000 } }),
      run({ audits: { "total-blocking-time": { numericValue: 180 } }, bytes: { script: 50_000 } }),
      run({ audits: { "total-blocking-time": { numericValue: 120 } }, bytes: { script: 40_000 } }),
    ];
    const outcome = check(runs);
    expect(outcome.violations).toEqual([]);
    expect(outcome.medians.metrics.totalBlockingTimeMs).toBe(120);
    expect(outcome.medians.bytes.javascript).toBe(40_000);
    expect(outcome.medians.requestCount).toBe(6);
  });

  it("is judged by the median, not the mean: one run far off changes nothing (a mean of 0.9 would fail it)", () => {
    const outcome = check([blockedRun(0), blockedRun(1), blockedRun(1)]);
    expect(outcome.violations).toEqual([]);
    expect(outcome.medians.scores.performance).toBe(1);
  });
});

describe("a page over a budget", () => {
  it("is refused naming the page, the measurement, its value and the budget", () => {
    const runs = Array.from({ length: 3 }, () =>
      run({
        audits: {
          "largest-contentful-paint": { numericValue: 2500 },
          "total-blocking-time": { numericValue: 250 },
          "cumulative-layout-shift": { numericValue: 0.03 },
        },
        bytes: { script: 70_000, stylesheet: 45_000, font: 2_000, image: 3_000 },
        requestCount: 12,
      }),
    );
    expect(check(runs).violations).toEqual([
      "/page/: largest contentful paint 2500 ms is over the budget of 2000 ms",
      "/page/: total blocking time 250 ms is over the budget of 200 ms",
      "/page/: cumulative layout shift 0.03 is over the budget of 0.02",
      "/page/: JavaScript 70000 bytes is over the budget of 60000 bytes",
      "/page/: CSS 45000 bytes is over the budget of 40000 bytes",
      "/page/: fonts 2000 bytes is over the budget of 1000 bytes",
      "/page/: images 3000 bytes is over the budget of 1000 bytes",
      "/page/: 12 requests is over the budget of 10 requests",
    ]);
  });

  it("is refused for a median score under the floor, in the category's own words", () => {
    const runs = [
      run({ audits: { "image-alt": { score: 0 } } }),
      run({ audits: { "image-alt": { score: 0 } } }),
      run(),
    ];
    expect(check(runs).violations).toEqual([
      "/page/: accessibility score 41.18 is below the budget of 95",
    ]);
  });

  it("is refused for each category, in the order performance, accessibility, best practices, SEO", () => {
    const failing = (id: string) => ({ [id]: { score: 0 } });
    const runs = Array.from({ length: 3 }, () =>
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
      "/page/: performance score 90 is below the budget of 95",
      "/page/: accessibility score 58.82 is below the budget of 95",
      "/page/: best practices score 50 is below the budget of 95",
      "/page/: SEO score 85.71 is below the budget of 95",
    ]);
  });

  it("is judged at the budget exactly: a score of 95 passes, one hair under fails", () => {
    const at = Array.from({ length: 3 }, () => run({ audits: { "speed-index": { score: 0.5 } } }));
    const withScore = (score: number) =>
      at.map((summary) => ({ ...summary, scores: { ...summary.scores, performance: score } }));
    expect(check(withScore(0.95)).violations).toEqual([]);
    expect(check(withScore(0.9499)).violations).toEqual([
      "/page/: performance score 94.99 is below the budget of 95",
    ]);
  });
});

describe("a page that was measured wrongly", () => {
  it("is refused when fewer than three runs were taken", () => {
    expect(RUNS).toBe(3);
    expect(check([run(), run()]).violations).toEqual(["/page/: 2 runs were measured, not 3"]);
  });

  it("is refused for a request to anywhere but the local server, naming each address once", () => {
    const requests = [
      `${ORIGIN}/page/`,
      "https://fonts.example/inter.woff2",
      `${ORIGIN}.evil.example/x.js`,
      "http://127.0.0.1:4001/other.js",
    ];
    const runs = [run({ requests }), run({ requests }), run()];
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
      runs: [run({ requests }), run({ requests }), run({ requests })],
      budget: BUDGET,
      excludedAudits: [],
    });
    expect(outcome.violations).toEqual([
      "/page/: a request to http://127.0.0.1:4002/x is not to a local server (http://127.0.0.1:4000, http://127.0.0.1:4001)",
    ]);
  });

  it("is refused when it ended at another address than the one asked for", () => {
    const runs = [run(), run({ url: `${ORIGIN}/elsewhere/` }), run()];
    expect(check(runs).violations).toEqual([
      "/page/: the page ended at http://127.0.0.1:4000/elsewhere/, not at http://127.0.0.1:4000/page/",
    ]);
  });
});

describe("an excluded audit", () => {
  const failingRuns = () =>
    Array.from({ length: 3 }, () => run({ audits: { "is-crawlable": { score: 0 } } }));

  it("fails a page that does not exclude it, and not one that does, without lowering the floor", () => {
    expect(check(failingRuns()).violations).toEqual([
      "/page/: SEO score 42.86 is below the budget of 95",
    ]);
    const outcome = check(failingRuns(), ["is-crawlable"]);
    expect(outcome.violations).toEqual([]);
    expect(outcome.medians.scores.seo).toBe(1);
  });

  it("is refused as unused when the audit passes in every run", () => {
    expect(check([run(), run(), run()], ["is-crawlable"]).violations).toEqual([
      '/page/: the exclusion of "is-crawlable" is unused, as the audit passes in every run',
    ]);
  });

  it("is refused as unused when the report has no such audit", () => {
    expect(check([run(), run(), run()], ["no-such-audit"]).violations).toEqual([
      '/page/: the exclusion of "no-such-audit" is unused, as the audit passes in every run',
    ]);
  });

  it("is used when the audit fails in only one run", () => {
    const runs = [run({ audits: { "is-crawlable": { score: 0 } } }), run(), run()];
    expect(check(runs, ["is-crawlable"]).violations).toEqual([]);
  });

  it("takes only that audit out of the score: another failing audit still counts", () => {
    const runs = Array.from({ length: 3 }, () =>
      run({ audits: { "is-crawlable": { score: 0 }, "meta-description": { score: 0 } } }),
    );
    expect(check(runs, ["is-crawlable"]).violations).toEqual([
      "/page/: SEO score 66.67 is below the budget of 95",
    ]);
  });
});
