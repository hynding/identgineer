import { describe, expect, it } from "vitest";
import { describeRuns } from "./describe-runs.ts";
import { makeReport } from "./report-fixtures.ts";
import { summarise } from "./summary.ts";

describe("the runs of a page, as a line of the log", () => {
  it("names each run's performance score, largest contentful paint, blocking time, main-thread work and the machine's benchmark index, in the order they were taken", () => {
    const runs = [
      summarise(
        makeReport({
          audits: {
            "total-blocking-time": { numericValue: 2013.4 },
            "largest-contentful-paint": { numericValue: 1356.2 },
          },
          benchmarkIndex: 2300.7,
          mainThreadMs: 3100.2,
        }),
      ),
      summarise(
        makeReport({
          audits: {
            "total-blocking-time": { numericValue: 61 },
            "largest-contentful-paint": { numericValue: 1357.9 },
          },
          benchmarkIndex: 1800,
          mainThreadMs: 990,
        }),
      ),
    ];
    expect(describeRuns(runs)).toBe(
      "  runs: TBT 2013 61 ms; LCP 1356 1358 ms; performance 100 100; main-thread work 3100 990 ms; benchmark index 2301 1800",
    );
  });
});
