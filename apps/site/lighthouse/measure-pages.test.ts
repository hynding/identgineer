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
      const { pages: measurements } = JSON.parse(
        readFileSync(join(out, "measurements.json"), "utf8"),
      ) as { pages: { page: string; runs: unknown[] }[] };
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
    const passes: string[] = [];
    await measurePages({
      www,
      pages: PAGES,
      measureOnce: (url) => Promise.resolve(reported(url)),
      budgetFor: () => DEFAULT_BUDGET,
      excludedAuditsFor: () => [],
      onPass: (pass, measurement, pages) =>
        passes.push(`${String(measurement)}.${String(pass)} ${String(pages)}`),
    });
    expect(passes).toEqual(["1.1 3", "1.2 3", "1.3 3", "1.4 3", "1.5 3"]);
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
      expect(result.recovered[0]?.earlier).toHaveLength(1);
      expect(result.recovered[0]?.earlier[0]?.runs).toHaveLength(RUNS);
      expect(result.recovered[0]?.earlier[0]?.violations).toEqual([
        "/b/: total blocking time 2000 ms is over the budget of 300 ms",
      ]);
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
        "/b/: 60 requests is over the budget of 55 requests in every run",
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
        type Runs = { metrics: { totalBlockingTimeMs: number } }[];
        const { pages: measurements } = JSON.parse(
          readFileSync(join(out, "measurements.json"), "utf8"),
        ) as { pages: { page: string; runs: Runs; earlierMeasurements?: { runs: Runs }[] }[] };
        const kept = measurements.find(({ page }) => page === "/b/");
        expect(kept?.runs.map((run) => run.metrics.totalBlockingTimeMs)).toEqual(
          Array.from({ length: RUNS }, () => 50),
        );
        expect(
          kept?.earlierMeasurements?.map((earlier) =>
            earlier.runs.map((run) => run.metrics.totalBlockingTimeMs),
          ),
        ).toEqual([Array.from({ length: RUNS }, () => 2000)]);
        expect(
          measurements.find(({ page }) => page === "/a/")?.earlierMeasurements,
        ).toBeUndefined();
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    });
  });
  describe("calibrated", () => {
    /**
     * A measurement where /b/ is slow in the measurements `slowIn` names (from 1), and the
     * calibration of each measurement is `machine(measurement)`; the order of the calls is kept.
     */
    function calibrated(
      slowIn: (measurement: number) => boolean,
      machine: (measurement: number) => number,
      out?: string,
    ) {
      const order: string[] = [];
      const seen = new Map<string, number>();
      let calibrations = 0;
      return {
        order,
        result: measurePages({
          www,
          pages: PAGES,
          measureOnce: (url) => {
            const path = new URL(url).pathname;
            order.push(path);
            const count = (seen.get(path) ?? 0) + 1;
            seen.set(path, count);
            const slow = path === "/b/" && slowIn(Math.ceil(count / RUNS));
            return Promise.resolve(
              reported(url, {
                audits: { "total-blocking-time": { numericValue: slow ? 900 : 10 } },
              }),
            );
          },
          // Each measurement calibrates once before its first pass and once after each pass.
          calibrate: () => {
            order.push("calibrate");
            calibrations += 1;
            return Promise.resolve(machine(Math.ceil(calibrations / (RUNS + 1))));
          },
          budgetFor: () => DEFAULT_BUDGET,
          excludedAuditsFor: () => [],
          ...(out === undefined ? {} : { out }),
        }),
      };
    }

    it("measures the calibration page before the first pass and after each, and only for a measurement that is made", async () => {
      const { order, result } = calibrated(
        () => false,
        () => 900,
      );
      await result;
      expect(order).toEqual([
        "calibrate",
        ...Array.from({ length: RUNS }, () => ["/a/", "/b/", "/c/", "calibrate"]).flat(),
      ]);
      expect((await result).calibrations).toEqual([Array.from({ length: RUNS + 1 }, () => 900)]);
    });

    it("measures a page a third time when the machine was too slow during the second, and passes it only on a measurement within budget", async () => {
      const { order, result } = calibrated(
        (measurement) => measurement < 3,
        (measurement) => (measurement === 2 ? 2500 : 900),
      );
      const { violations, recovered, calibrations } = await result;
      expect(order.filter((path) => path === "/b/")).toHaveLength(RUNS * 3);
      expect(violations).toEqual([]);
      expect(recovered.map((page) => [page.page, page.earlier.length])).toEqual([["/b/", 2]]);
      expect(recovered[0]?.earlier[1]?.calibrations).toEqual(
        Array.from({ length: RUNS + 1 }, () => 2500),
      );
      expect(calibrations.map((each) => each.length)).toEqual([RUNS + 1, RUNS + 1, RUNS + 1]);
    });

    it("fails a page that is slow in its third measurement too, saying the machine was too slow, and measures it no more", async () => {
      const { order, result } = calibrated(
        () => true,
        () => 2500,
      );
      const { violations } = await result;
      expect(order.filter((path) => path === "/b/")).toHaveLength(RUNS * 3);
      expect(violations).toEqual([
        "/b/: total blocking time 900 ms is over the budget of 300 ms",
        "/b/: the machine was too slow or busy to measure by: the calibration page's main-thread work was 2500 2500 2500 2500 2500 2500 ms (usually 440 to 860, at most 1100)",
      ]);
    });

    it("fails a page slow in its second measurement when the machine was not, without a third, whatever the first was", async () => {
      const { order, result } = calibrated(
        () => true,
        (measurement) => (measurement === 1 ? 2500 : 900),
      );
      const { violations } = await result;
      expect(order.filter((path) => path === "/b/")).toHaveLength(RUNS * 2);
      expect(violations).toEqual(["/b/: total blocking time 900 ms is over the budget of 300 ms"]);
    });

    it("never turns a failure into a pass on a machine too slow to measure by: it buys only the third measurement and the message", async () => {
      const seen = new Map<string, number>();
      const { violations, recovered, calibrations } = await measurePages({
        www,
        pages: PAGES,
        measureOnce: (url) => {
          const path = new URL(url).pathname;
          const count = (seen.get(path) ?? 0) + 1;
          seen.set(path, count);
          // /a/ is over a byte budget in one run and slow; /b/ is slow in every measurement;
          // /c/ is within every budget.
          if (path === "/a/") {
            return Promise.resolve(
              reported(url, {
                bytes: count === 2 ? { stylesheet: 90_000 } : {},
                audits: { "total-blocking-time": { numericValue: 900 } },
              }),
            );
          }
          const slow = path === "/b/";
          return Promise.resolve(
            reported(url, { audits: { "total-blocking-time": { numericValue: slow ? 900 : 10 } } }),
          );
        },
        calibrate: () => Promise.resolve(99_999),
        budgetFor: () => DEFAULT_BUDGET,
        excludedAuditsFor: () => [],
      });
      expect([...seen]).toEqual([
        ["/a/", RUNS],
        ["/b/", RUNS * 3],
        ["/c/", RUNS],
      ]);
      expect(calibrations).toHaveLength(3);
      expect(recovered).toEqual([]);
      const machine =
        "the machine was too slow or busy to measure by: the calibration page's main-thread work was 99999 99999 99999 99999 99999 99999 ms";
      expect(violations.filter((line) => line.startsWith("/a/"))).toEqual([
        "/a/: CSS 90000 bytes is over the budget of 40000 bytes in run 2",
        "/a/: total blocking time 900 ms is over the budget of 300 ms",
        expect.stringContaining(`/a/: ${machine}`),
      ]);
      expect(violations.filter((line) => line.startsWith("/b/"))).toEqual([
        "/b/: total blocking time 900 ms is over the budget of 300 ms",
        expect.stringContaining(`/b/: ${machine}`),
      ]);
      expect(violations.filter((line) => line.startsWith("/c/"))).toEqual([]);
    });

    it("keeps each measurement's calibrations in the measurements", async () => {
      const out = mkdtempSync(join(tmpdir(), "idg-reports-"));
      try {
        const { result } = calibrated(
          (measurement) => measurement === 1,
          (measurement) => 900 + measurement,
          out,
        );
        await result;
        const kept = JSON.parse(readFileSync(join(out, "measurements.json"), "utf8")) as {
          calibrations: number[][];
          pages: {
            page: string;
            calibrations: number[];
            earlierMeasurements?: { calibrations: number[] }[];
          }[];
        };
        expect(kept.calibrations).toEqual([
          Array.from({ length: RUNS + 1 }, () => 901),
          Array.from({ length: RUNS + 1 }, () => 902),
        ]);
        const b = kept.pages.find(({ page }) => page === "/b/");
        expect(b?.calibrations).toEqual(Array.from({ length: RUNS + 1 }, () => 902));
        expect(b?.earlierMeasurements?.map((each) => each.calibrations)).toEqual([
          Array.from({ length: RUNS + 1 }, () => 901),
        ]);
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    });
  });
});
