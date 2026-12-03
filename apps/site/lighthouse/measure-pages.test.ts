import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "./budgets.ts";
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

  it("takes the runs of a page far apart, one pass over every page after another, so that a stretch of a slow machine spoils one run of a page and not the three", async () => {
    const asked: string[] = [];
    const result = await measure((url) => {
      asked.push(new URL(url).pathname);
      return Promise.resolve(reported(url));
    });
    expect(asked).toEqual(["/a/", "/b/", "/c/", "/a/", "/b/", "/c/", "/a/", "/b/", "/c/"]);
    expect(result.violations).toEqual([]);
    expect(result.outcomes.map((outcome) => outcome.page)).toEqual(["/a/", "/b/", "/c/"]);
  });

  it("judges each page by the median of its three runs", async () => {
    let calls = 0;
    const blocking = [100, 200, 900];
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
    expect(asked).toEqual(["/a/", "/b/", "/c/", "/a/", "/b/", "/c/", "/a/", "/c/"]);
    expect(result.violations).toEqual([
      "/b/: Lighthouse failed with ERRORED_DOCUMENT_REQUEST: Status code: 500",
    ]);
    expect(result.outcomes.map((outcome) => outcome.page)).toEqual(["/a/", "/c/"]);
  });

  it("keeps the report of the run that is the median in the performance score, and no other", async () => {
    const out = mkdtempSync(join(tmpdir(), "idg-reports-"));
    try {
      const scores = [0.7, 1, 0.9];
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
        ["/a/", 3],
        ["/b/", 3],
        ["/c/", 3],
      ]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
