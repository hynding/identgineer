import type { RunSummary } from "./summary.ts";

/**
 * One run's values on a line of the log, for a page that broke a budget: the median hides whether
 * a page was slow in every run or in two of them, and whether the machine was slower while it
 * was, which the log must say, as the reports of a run are kept only for its typical run.
 */
export function describeRuns(runs: readonly RunSummary[]): string {
  const list = (value: (run: RunSummary) => number): string =>
    runs.map((run) => value(run).toFixed(0)).join(" ");
  return [
    `  runs: TBT ${list((run) => run.metrics.totalBlockingTimeMs)} ms`,
    `LCP ${list((run) => run.metrics.largestContentfulPaintMs)} ms`,
    `performance ${list((run) => run.scores.performance * 100)}`,
    `main-thread work ${list((run) => run.mainThreadMs)} ms`,
    `benchmark index ${list((run) => run.benchmarkIndex)}`,
  ].join("; ");
}
