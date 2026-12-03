import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { buildWithBackend } from "../scripts/build-with-backend.ts";
import { startStaticServer } from "../scripts/static-server.ts";
import {
  RUNS,
  checkPage,
  median,
  type Budget,
  type Medians,
  type PageOutcome,
} from "./evaluate.ts";
import { describeCalibrations, disturbed } from "./calibration.ts";
import { startFakeCms } from "./fake-cms.ts";
import type { RunReport } from "./measure.ts";
import type { RunSummary } from "./summary.ts";
import { slugOf, type Target } from "./targets.ts";

export interface MeasureOptions {
  /** The built site, served as it is deployed. */
  readonly www: string;
  readonly pages: readonly Target[];
  /** Measures a page once, at an address; the runs of a page are `RUNS` calls of it. */
  readonly measureOnce: (url: string) => Promise<RunReport>;
  /**
   * Measures the calibration page once and gives its main-thread work (`calibration.ts`): before
   * the first pass of a measurement and after each pass. Without it, nothing is calibrated.
   */
  readonly calibrate?: () => Promise<number>;
  /** Where each page's report and the measurements are written; nothing is written without it. */
  readonly out?: string;
  readonly budgetFor: (page: string) => Budget;
  readonly excludedAuditsFor: (page: string) => readonly string[];
  /** Called as each pass over the pages begins: the pass from 1, the measurement from 1, the pages. */
  readonly onPass?: (pass: number, measurement: number, pages: number) => void;
  /** Called with each page's outcome as it is judged, or with the error that kept it from being measured. */
  readonly onPage?: (page: Target, result: PageOutcome | Error) => void;
}

/** A measurement of a page that broke a budget, before the one it is judged by. */
export interface EarlierMeasurement {
  readonly violations: readonly string[];
  readonly runs: readonly RunSummary[];
  readonly calibrations: readonly number[];
}

export interface MeasureResult {
  readonly outcomes: readonly PageOutcome[];
  /** Every way a page broke its budgets or was measured wrongly, each naming the page. */
  readonly violations: readonly string[];
  /**
   * The pages that broke only the time budgets in a measurement and none in the last one, with
   * what each earlier measurement found: said, and not failed.
   */
  readonly recovered: readonly {
    readonly page: string;
    readonly earlier: readonly EarlierMeasurement[];
  }[];
  /** The calibrations of each measurement, in order: the first over every page, then the others. */
  readonly calibrations: readonly (readonly number[])[];
}

/**
 * The most times a page is measured. A page that broke nothing but the time budgets is measured a
 * second time, alone, after the others; a third time only when the calibration says the machine
 * was too slow or busy during the second. A pass is never given by a measurement but one within
 * every budget.
 */
export const MEASUREMENTS = 3;

interface Measurement {
  readonly page: string;
  readonly medians: Medians;
  readonly runs: readonly RunSummary[];
  readonly calibrations: readonly number[];
  /** The measurements that broke a budget, before the one the page is judged by. */
  readonly earlierMeasurements?: readonly {
    readonly medians: Medians;
    readonly runs: readonly RunSummary[];
    readonly calibrations: readonly number[];
  }[];
}

/**
 * The ingest key of the property the build with a backend tracks itself under. It is only a key of
 * the right form: the fake CMS the pages talk to has no property, and nothing is ever sent to it.
 */
export const TRACKING_KEY = "pk_site_lighthouse_0123456789";

/** A build being served on the local machine. */
interface Served {
  readonly origin: string;
  /** Every origin a page of the build may ask: its own and its backend's. */
  readonly origins: readonly string[];
  readonly close: () => Promise<void>;
}

function originOf(server: Server): string {
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

function closing(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

async function serveDefault(www: string): Promise<Served> {
  const server = await startStaticServer(www, 0);
  const origin = originOf(server);
  return { origin, origins: [origin], close: () => closing(server) };
}

/**
 * The build with a backend, served with a CMS that knows no visitor, both on the local machine: the
 * CMS is started first because its address is written into the pages, and told the site's once
 * that is known.
 */
async function serveWithBackend(www: string): Promise<Served> {
  let siteOrigin = "";
  const cms = await startFakeCms(() => siteOrigin);
  let folder: string;
  let site: Server;
  try {
    folder = buildWithBackend(www, originOf(cms), TRACKING_KEY);
    site = await startStaticServer(folder, 0);
  } catch (error) {
    await closing(cms);
    throw error;
  }
  siteOrigin = originOf(site);
  return {
    origin: siteOrigin,
    origins: [siteOrigin, originOf(cms)],
    close: async () => {
      await Promise.all([closing(site), closing(cms)]);
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

/** The report of the run whose performance score is the median of the runs: the one that is kept. */
function typicalRun(reports: readonly RunReport[]): RunReport | undefined {
  const typical = median(reports.map((report) => report.summary.scores.performance));
  return reports.find((report) => report.summary.scores.performance === typical);
}

/** The run with the lowest performance score, the earliest of equals: the one to read for what went wrong. */
function worstRun(reports: readonly RunReport[]): RunReport | undefined {
  return reports.reduce<RunReport | undefined>(
    (worst, report) =>
      worst === undefined || report.summary.scores.performance < worst.summary.scores.performance
        ? report
        : worst,
    undefined,
  );
}

function keep(out: string, target: Target, reports: readonly RunReport[], failed: boolean): void {
  const folder = join(out, slugOf(target));
  mkdirSync(folder, { recursive: true });
  const typical = typicalRun(reports);
  if (typical === undefined) return;
  writeFileSync(join(folder, "report.json"), typical.json);
  writeFileSync(join(folder, "report.html"), typical.html);
  const worst = failed ? worstRun(reports) : undefined;
  if (worst === undefined) return;
  writeFileSync(join(folder, "report-worst.json"), worst.json);
  writeFileSync(join(folder, "report-worst.html"), worst.html);
}

/** What was measured of a page in one measurement: where it was served, and each run's report. */
interface Measured {
  readonly origin: string;
  readonly origins: readonly string[];
  readonly reports: RunReport[];
}

/** One measurement of some pages: each page's runs, the pages that failed, and the calibrations. */
interface Round {
  readonly taken: Map<string, Measured>;
  readonly failed: Map<string, Error>;
  readonly calibrations: readonly number[];
}

/** A page's measurement, judged, with the calibrations taken around it. */
interface Judged {
  readonly measured: Measured;
  readonly outcome: PageOutcome;
  readonly calibrations: readonly number[];
}

/**
 * Measures every page five times on a local server of the build, judges each by its budgets, and
 * keeps the report of its typical run. The runs are five passes over all the pages, not five runs
 * of a page one after another: a machine that is slow for a minute (another job on the same host)
 * spoils the runs that fall in it, which are then one of each page's five, not all, and the median
 * is a run that was not. A page that broke only the time budgets is measured again (`MEASUREMENTS`)
 * and judged by its last measurement; anything else it broke, in any run, fails it. A page that
 * cannot be measured is a violation like any other, so the rest are still measured and every
 * problem is reported at once.
 */
export async function measurePages(options: MeasureOptions): Promise<MeasureResult> {
  const serving = new Map<Target["build"], Served>();
  const served = async (build: Target["build"]): Promise<Served> => {
    const found = serving.get(build);
    if (found !== undefined) return found;
    const started = await (build === "backend"
      ? serveWithBackend(options.www)
      : serveDefault(options.www));
    serving.set(build, started);
    return started;
  };
  const calibrate = async (calibrations: number[]): Promise<void> => {
    if (options.calibrate !== undefined) calibrations.push(await options.calibrate());
  };
  const measureRound = async (pages: readonly Target[], measurement: number): Promise<Round> => {
    const taken = new Map<string, Measured>();
    const failed = new Map<string, Error>();
    const calibrations: number[] = [];
    await calibrate(calibrations);
    for (let pass = 1; pass <= RUNS; pass += 1) {
      options.onPass?.(pass, measurement, pages.length);
      for (const target of pages) {
        if (failed.has(target.id)) continue;
        try {
          const { origin, origins } = await served(target.build);
          const reports = taken.get(target.id)?.reports ?? [];
          reports.push(await options.measureOnce(`${origin}${target.path}`));
          taken.set(target.id, { origin, origins, reports });
        } catch (error) {
          failed.set(target.id, error instanceof Error ? error : new Error(String(error)));
        }
      }
      await calibrate(calibrations);
    }
    return { taken, failed, calibrations };
  };
  const judge = (target: Target, measured: Measured): PageOutcome =>
    checkPage({
      page: target.id,
      expectedUrl: `${measured.origin}${target.path}`,
      origins: measured.origins,
      runs: measured.reports.map((report) => report.summary),
      budget: options.budgetFor(target.id),
      excludedAudits: options.excludedAuditsFor(target.id),
    });
  const history = new Map<string, Judged[]>();
  const failures = new Map<string, Error>();
  const calibrations: (readonly number[])[] = [];
  try {
    let pending = options.pages;
    for (let measurement = 1; measurement <= MEASUREMENTS && pending.length > 0; measurement += 1) {
      const round = await measureRound(pending, measurement);
      calibrations.push(round.calibrations);
      for (const target of pending) {
        const failure = round.failed.get(target.id);
        const measured = round.taken.get(target.id);
        if (failure !== undefined || measured === undefined) {
          failures.set(target.id, failure ?? new Error("The page was not measured"));
          continue;
        }
        const judged = {
          measured,
          outcome: judge(target, measured),
          calibrations: round.calibrations,
        };
        history.set(target.id, [...(history.get(target.id) ?? []), judged]);
      }
      pending = pending.filter((target) => {
        const last = history.get(target.id)?.at(-1);
        if (failures.has(target.id) || last?.outcome.confirmable !== true) return false;
        return measurement === 1 || disturbed(last.calibrations);
      });
    }
  } finally {
    await Promise.all([...serving.values()].map((started) => started.close()));
  }
  const outcomes: PageOutcome[] = [];
  const violations: string[] = [];
  const recovered: MeasureResult["recovered"][number][] = [];
  const measurements: Measurement[] = [];
  for (const target of options.pages) {
    const failure = failures.get(target.id);
    const judged = history.get(target.id) ?? [];
    const last = judged.at(-1);
    if (failure !== undefined || last === undefined) {
      const error = failure ?? new Error("The page was not measured");
      violations.push(`${target.id}: ${error.message}`);
      options.onPage?.(target, error);
      continue;
    }
    const { outcome } = last;
    const earlier = judged.slice(0, -1);
    const failed = outcome.violations.length > 0;
    if (options.out !== undefined) keep(options.out, target, last.measured.reports, failed);
    measurements.push({
      page: target.id,
      medians: outcome.medians,
      runs: outcome.runs,
      calibrations: last.calibrations,
      ...(earlier.length === 0
        ? {}
        : {
            earlierMeasurements: earlier.map((before) => ({
              medians: before.outcome.medians,
              runs: before.outcome.runs,
              calibrations: before.calibrations,
            })),
          }),
    });
    outcomes.push(outcome);
    violations.push(...outcome.violations);
    if (failed && disturbed(last.calibrations)) {
      violations.push(
        `${target.id}: the machine was too slow or busy to measure by: ${describeCalibrations(last.calibrations)}`,
      );
    }
    if (!failed && earlier.length > 0) {
      recovered.push({
        page: target.id,
        earlier: earlier.map((before) => ({
          violations: before.outcome.violations,
          runs: before.outcome.runs,
          calibrations: before.calibrations,
        })),
      });
    }
    options.onPage?.(target, outcome);
  }
  if (options.out !== undefined) {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(
      join(options.out, "measurements.json"),
      `${JSON.stringify({ calibrations, pages: measurements }, null, 2)}\n`,
    );
  }
  return { outcomes, violations, recovered, calibrations };
}
