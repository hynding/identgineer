import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "./budgets.ts";
import { RUNS } from "./evaluate.ts";
import type { RunReport } from "./measure.ts";
import { measurePages } from "./measure-pages.ts";
import { makeReport } from "./report-fixtures.ts";
import { summarise } from "./summary.ts";
import type { Target } from "./targets.ts";

const PAGES: readonly Target[] = [
  { id: "/a/", path: "/a/", build: "default" },
  { id: "/b/", path: "/b/", build: "default" },
  { id: "/c/", path: "/c/", build: "default" },
];

/** What a run of a page reports: a page that passes, as if it had been loaded at `url`. */
function reported(url: string, options: Parameters<typeof makeReport>[0] = {}): RunReport {
  return {
    summary: summarise(makeReport({ url, ...options })),
    json: `{"url":"${url}"}`,
    html: `<p>${url}</p>`,
  };
}

describe("measuring the pages", () => {
  let www: string;

  beforeAll(() => {
    www = mkdtempSync(join(tmpdir(), "idg-measure-"));
    writeFileSync(join(www, "_headers.json"), JSON.stringify({ headers: {}, files: {} }));
  });

  afterAll(() => {
    rmSync(www, { recursive: true, force: true });
  });

  function measure(
    measureOnce: (url: string) => Promise<RunReport>,
    options: { out?: string } = {},
  ) {
    return measurePages({
      www,
      pages: PAGES,
      measureOnce,
      budgetFor: () => DEFAULT_BUDGET,
      excludedAuditsFor: () => [],
      ...options,
    });
  }

  it("takes the runs of a page far apart, one pass over every page after another, so that a stretch of a slow machine spoils one run of a page and not all of them", async () => {
    const asked: string[] = [];
    const result = await measure((url) => {
      asked.push(new URL(url).pathname);
      return Promise.resolve(reported(url));
    });
    expect(asked).toEqual(Array.from({ length: RUNS }, () => ["/a/", "/b/", "/c/"]).flat());
    expect(result.violations).toEqual([]);
    expect(result.outcomes.map((outcome) => outcome.page)).toEqual(["/a/", "/b/", "/c/"]);
  });

  it("judges each page by the median of its five runs", async () => {
    let calls = 0;
    const blocking = [100, 200, 900, 150, 900];
    const result = await measure((url) => {
      calls += 1;
      const pass = Math.floor((calls - 1) / PAGES.length);
      const metric = url.endsWith("/b/") ? blocking[pass] : 10;
      return Promise.resolve(
        reported(url, { audits: { "total-blocking-time": { numericValue: metric ?? 0 } } }),
      );
    });
    expect(result.outcomes.map((outcome) => outcome.medians.metrics.totalBlockingTimeMs)).toEqual([
      10, 200, 10,
    ]);
    expect(blocking).toHaveLength(RUNS);
  });

  it("names a page that could not be measured and goes on with the others, without measuring it again", async () => {
    const asked: string[] = [];
    const result = await measure((url) => {
      const path = new URL(url).pathname;
      if (path === "/b/" && asked.filter((earlier) => earlier === "/b/").length === 1) {
        asked.push(path);
        return Promise.reject(
          new Error("Lighthouse failed with ERRORED_DOCUMENT_REQUEST: Status code: 500"),
        );
      }
      asked.push(path);
      return Promise.resolve(reported(url));
    });
    expect(asked).toEqual([
      "/a/",
      "/b/",
      "/c/",
      "/a/",
      "/b/",
      "/c/",
      ...Array.from({ length: RUNS - 2 }, () => ["/a/", "/c/"]).flat(),
    ]);
    expect(result.violations).toEqual([
      "/b/: Lighthouse failed with ERRORED_DOCUMENT_REQUEST: Status code: 500",
    ]);
    expect(result.outcomes.map((outcome) => outcome.page)).toEqual(["/a/", "/c/"]);
  });

  it("keeps the report of the run that is the median in the performance score, and no other", async () => {
    const out = mkdtempSync(join(tmpdir(), "idg-reports-"));
    try {
      const scores = [0.7, 1, 0.9, 0.8, 0.95];
      let calls = 0;
      await measure(
        (url) => {
          const pass = Math.floor(calls / PAGES.length);
          calls += 1;
          return Promise.resolve({
            ...reported(url, { audits: { "speed-index": { score: scores[pass] ?? 0 } } }),
            json: `{"pass":${String(pass)}}`,
            html: `<p>pass ${String(pass)}</p>`,
          });
        },
        { out },
      );
      expect(readFileSync(join(out, "a", "report.json"), "utf8")).toBe('{"pass":2}');
      expect(readFileSync(join(out, "a", "report.html"), "utf8")).toBe("<p>pass 2</p>");
      const measurements = JSON.parse(readFileSync(join(out, "measurements.json"), "utf8")) as {
        page: string;
        runs: unknown[];
      }[];
      expect(measurements.map(({ page, runs }) => [page, runs.length])).toEqual([
        ["/a/", RUNS],
        ["/b/", RUNS],
        ["/c/", RUNS],
      ]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it.each(Array.from({ length: RUNS }, (_, index) => index + 1))(
    "fails a page that asked another host in run %d of its first measurement, without measuring it again",
    async (bad) => {
      const asked: string[] = [];
      const seen = new Map<string, number>();
      const result = await measure((url) => {
        const path = new URL(url).pathname;
        asked.push(path);
        const count = (seen.get(path) ?? 0) + 1;
        seen.set(path, count);
        const foreign = path === "/c/" && count === bad;
        return Promise.resolve(
          reported(url, {
            // Slow too, which alone would be measured again.
            audits: { "total-blocking-time": { numericValue: path === "/c/" ? 2000 : 10 } },
            requests: foreign ? [url, "http://redirect.example/"] : [url],
          }),
        );
      });
      expect(asked.filter((path) => path === "/c/")).toHaveLength(RUNS);
      expect(result.recovered).toEqual([]);
      expect(result.violations.map((violation) => violation.replace(/:\d+/g, ":PORT"))).toEqual([
        "/c/: a request to http://redirect.example/ is not to a local server (http://127.0.0.1:PORT)",
        "/c/: total blocking time 2000 ms is over the budget of 300 ms",
      ]);
    },
  );

  it.each(Array.from({ length: RUNS }, (_, index) => index + 1))(
    "fails a page that ended at another address in run %d of its first measurement, without measuring it again",
    async (bad) => {
      const asked: string[] = [];
      const seen = new Map<string, number>();
      const result = await measure((url) => {
        const path = new URL(url).pathname;
        asked.push(path);
        const count = (seen.get(path) ?? 0) + 1;
        seen.set(path, count);
        const moved = path === "/c/" && count === bad;
        return Promise.resolve(reported(moved ? "http://redirect.example/" : url));
      });
      expect(asked.filter((path) => path === "/c/")).toHaveLength(RUNS);
      expect(result.violations.map((violation) => violation.replace(/:\d+/g, ":PORT"))).toEqual([
        "/c/: a request to http://redirect.example/ is not to a local server (http://127.0.0.1:PORT)",
        "/c/: the page ended at http://redirect.example/, not at http://127.0.0.1:PORT/c/",
      ]);
    },
  );

  it("starts a pass for each of the five runs, and no pass of a second measurement when no page needs one", async () => {
    const passes: number[] = [];
    await measurePages({
      www,
      pages: PAGES,
      measureOnce: (url) => Promise.resolve(reported(url)),
      budgetFor: () => DEFAULT_BUDGET,
      excludedAuditsFor: () => [],
      onPass: (pass) => passes.push(pass),
    });
    expect(passes).toEqual([1, 2, 3, 4, 5]);
  });

  it("closes the server it measured on, whether the pages passed or not", async () => {
    let origin = "";
    await measure((url) => {
      origin = new URL(url).origin;
      return Promise.resolve(reported(url));
    });
    await expect(fetch(`${origin}/`)).rejects.toThrow();
    await measure((url) => {
      origin = new URL(url).origin;
      return Promise.reject(new Error("broken"));
    });
    await expect(fetch(`${origin}/`)).rejects.toThrow();
  });

  describe("a page over a budget", () => {
    /** Reports a total blocking time of `blocking(measurement)` for /b/ and nothing for the others. */
    function blockingOf(blocking: (measurement: number) => number, asked: string[] = []) {
      const seen = new Map<string, number>();
      return (url: string): Promise<RunReport> => {
        const path = new URL(url).pathname;
        asked.push(path);
        const count = (seen.get(path) ?? 0) + 1;
        seen.set(path, count);
        const measurement = Math.ceil(count / RUNS);
        const metric = path === "/b/" ? blocking(measurement) : 10;
        return Promise.resolve(
          reported(url, { audits: { "total-blocking-time": { numericValue: metric } } }),
        );
      };
    }

    it("is measured again, alone, and judged by that second measurement: a stretch of a slow machine that spoiled most of its runs does not fail it, and is said", async () => {
      const asked: string[] = [];
      const result = await measure(
        blockingOf((measurement) => (measurement === 1 ? 2000 : 50), asked),
      );
      expect(asked.slice(PAGES.length * RUNS)).toEqual(Array.from({ length: RUNS }, () => "/b/"));
      expect(result.violations).toEqual([]);
      expect(result.recovered).toHaveLength(1);
      expect(result.recovered[0]?.page).toBe("/b/");
      expect(result.recovered[0]?.runs).toHaveLength(RUNS);
      expect(result.recovered[0]?.violations.join("\n")).toContain("total blocking time 2000 ms");
    });

    it("fails when the second measurement breaks the budget too, naming what it measured", async () => {
      const result = await measure(blockingOf((measurement) => (measurement === 1 ? 2000 : 900)));
      expect(result.recovered).toEqual([]);
      expect(result.violations).toEqual([
        "/b/: total blocking time 900 ms is over the budget of 300 ms",
      ]);
    });

    it("is not measured a third time, and a page within its budgets is not measured twice", async () => {
      const asked: string[] = [];
      await measure(blockingOf(() => 2000, asked));
      expect(asked.filter((path) => path === "/b/")).toHaveLength(RUNS * 2);
      expect(asked.filter((path) => path === "/a/")).toHaveLength(RUNS);
    });

    it("is measured again when the second measurement could not be made, and fails with why", async () => {
      const seen = new Map<string, number>();
      const result = await measure((url) => {
        const path = new URL(url).pathname;
        const count = (seen.get(path) ?? 0) + 1;
        seen.set(path, count);
        if (path === "/b/" && count === RUNS + 2) {
          return Promise.reject(new Error("Lighthouse failed with NO_FCP: nothing was painted"));
        }
        const metric = path === "/b/" ? 2000 : 10;
        return Promise.resolve(
          reported(url, { audits: { "total-blocking-time": { numericValue: metric } } }),
        );
      });
      expect(result.recovered).toEqual([]);
      expect(result.violations).toEqual([
        "/b/: Lighthouse failed with NO_FCP: nothing was painted",
      ]);
    });

    it("is not measured again when it also broke a budget that does not depend on the machine, and fails with both", async () => {
      const asked: string[] = [];
      const result = await measure((url) => {
        const path = new URL(url).pathname;
        asked.push(path);
        const slowAndHeavy = path === "/b/";
        return Promise.resolve(
          reported(url, {
            audits: { "total-blocking-time": { numericValue: slowAndHeavy ? 2000 : 10 } },
            ...(slowAndHeavy ? { requestCount: 60 } : {}),
          }),
        );
      });
      expect(asked).toHaveLength(PAGES.length * RUNS);
      expect(result.recovered).toEqual([]);
      expect(result.violations).toEqual([
        "/b/: 60 requests is over the budget of 50 requests in every run",
        "/b/: total blocking time 2000 ms is over the budget of 300 ms",
      ]);
    });

    it.each(Array.from({ length: RUNS }, (_, index) => index + 1))(
      "fails when a run of the second measurement asks another host (run %d), though its times are within budget",
      async (bad) => {
        const seen = new Map<string, number>();
        const result = await measure((url) => {
          const path = new URL(url).pathname;
          const count = (seen.get(path) ?? 0) + 1;
          seen.set(path, count);
          const second = count > RUNS;
          const metric = path === "/b/" && !second ? 2000 : 10;
          const foreign = path === "/b/" && count === RUNS + bad;
          return Promise.resolve(
            reported(url, {
              audits: { "total-blocking-time": { numericValue: metric } },
              requests: foreign ? [url, "https://cdn.example/x.js"] : [url],
            }),
          );
        });
        expect(result.recovered).toEqual([]);
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]).toMatch(
          /^\/b\/: a request to https:\/\/cdn\.example\/x\.js is not to a local server \(http:\/\/127\.0\.0\.1:\d+\)$/,
        );
      },
    );

    it.each(Array.from({ length: RUNS }, (_, index) => index + 1))(
      "fails when a run of the second measurement ends at another address (run %d)",
      async (bad) => {
        const seen = new Map<string, number>();
        const result = await measure((url) => {
          const path = new URL(url).pathname;
          const count = (seen.get(path) ?? 0) + 1;
          seen.set(path, count);
          const metric = path === "/b/" && count <= RUNS ? 2000 : 10;
          const moved = path === "/b/" && count === RUNS + bad;
          return Promise.resolve(
            reported(moved ? url.replace("/b/", "/elsewhere/") : url, {
              audits: { "total-blocking-time": { numericValue: metric } },
            }),
          );
        });
        expect(result.recovered).toEqual([]);
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0]).toMatch(
          /^\/b\/: the page ended at http:\/\/127\.0\.0\.1:\d+\/elsewhere\/, not at http:\/\/127\.0\.0\.1:\d+\/b\/$/,
        );
      },
    );

    it("keeps the report of its worst run beside the typical one, as the trace of what went wrong, and only for a page that failed", async () => {
      const out = mkdtempSync(join(tmpdir(), "idg-reports-"));
      try {
        const seen = new Map<string, number>();
        await measure(
          (url) => {
            const path = new URL(url).pathname;
            const count = (seen.get(path) ?? 0) + 1;
            seen.set(path, count);
            const failing = path === "/b/";
            // The third run of the second measurement is the worst of the ones the page is judged by.
            const worst = failing && count === RUNS + 3;
            return Promise.resolve({
              ...reported(url, {
                audits: {
                  "total-blocking-time": {
                    numericValue: failing ? 900 : 10,
                    score: worst ? 0 : failing ? 0.5 : 1,
                  },
                },
              }),
              json: `{"run":${String(count)}}`,
              html: `<p>${String(count)}</p>`,
            });
          },
          { out },
        );
        expect(JSON.parse(readFileSync(join(out, "b", "report-worst.json"), "utf8"))).toEqual({
          run: RUNS + 3,
        });
        expect(readFileSync(join(out, "b", "report-worst.html"), "utf8")).toBe(
          `<p>${String(RUNS + 3)}</p>`,
        );
        expect(() => readFileSync(join(out, "a", "report-worst.json"), "utf8")).toThrow();
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    });

    it("keeps both measurements in the measurements, and the report of the second", async () => {
      const out = mkdtempSync(join(tmpdir(), "idg-reports-"));
      try {
        await measure(
          blockingOf((measurement) => (measurement === 1 ? 2000 : 50)),
          { out },
        );
        const measurements = JSON.parse(readFileSync(join(out, "measurements.json"), "utf8")) as {
          page: string;
          runs: { metrics: { totalBlockingTimeMs: number } }[];
          firstMeasurement?: { runs: { metrics: { totalBlockingTimeMs: number } }[] };
        }[];
        const kept = measurements.find(({ page }) => page === "/b/");
        expect(kept?.runs.map((run) => run.metrics.totalBlockingTimeMs)).toEqual(
          Array.from({ length: RUNS }, () => 50),
        );
        expect(kept?.firstMeasurement?.runs.map((run) => run.metrics.totalBlockingTimeMs)).toEqual(
          Array.from({ length: RUNS }, () => 2000),
        );
        expect(measurements.find(({ page }) => page === "/a/")?.firstMeasurement).toBeUndefined();
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    });
  });
});
