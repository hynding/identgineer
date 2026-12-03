import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { startStaticServer } from "../scripts/static-server.ts";
import { buildWithBackend } from "./backend-build.ts";
import {
  RUNS,
  checkPage,
  median,
  type Budget,
  type Medians,
  type PageOutcome,
} from "./evaluate.ts";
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
  /** Where each page's report and the measurements are written; nothing is written without it. */
  readonly out?: string;
  readonly budgetFor: (page: string) => Budget;
  readonly excludedAuditsFor: (page: string) => readonly string[];
  /** Called as each pass over the pages begins, from 1. */
  readonly onPass?: (pass: number) => void;
  /** Called with each page's outcome as it is judged, or with the error that kept it from being measured. */
  readonly onPage?: (page: Target, result: PageOutcome | Error) => void;
}

export interface MeasureResult {
  readonly outcomes: readonly PageOutcome[];
  /** Every way a page broke its budgets or was measured wrongly, each naming the page. */
  readonly violations: readonly string[];
  /**
   * The pages that broke a budget in the first measurement and kept them in the second, with what
   * the first one found: a stretch of a slow machine, as far as can be told, which is said and
   * not failed. A page that breaks a budget in both fails.
   */
  readonly recovered: readonly {
    readonly page: string;
    readonly violations: readonly string[];
    readonly runs: readonly RunSummary[];
  }[];
}

interface Measurement {
  readonly page: string;
  readonly medians: Medians;
  readonly runs: readonly RunSummary[];
  /** The measurement that broke a budget, before the one the page is judged by. */
  readonly firstMeasurement?: { readonly medians: Medians; readonly runs: readonly RunSummary[] };
}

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
    folder = buildWithBackend(www, originOf(cms));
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

/**
 * Measures every page three times on a local server of the build, judges each by its budgets, and
 * keeps the report of its typical run. The runs are three passes over all the pages, not three
 * runs of a page one after another: a machine that is slow for a minute (another job on the same
 * host) spoils the runs that fall in it, which are then one of each page's three, not all, and the
 * median is the run that was not. A page that cannot be measured is a violation like any other, so
 * the rest are still measured and every problem is reported at once.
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
  /** What was measured of a page in one measurement: where it was served, and each run's report. */
  interface Measured {
    readonly origin: string;
    readonly origins: readonly string[];
    readonly reports: RunReport[];
  }
  /** One measurement of some pages: `RUNS` passes over them, each page failing alone and for good. */
  const measureRound = async (
    pages: readonly Target[],
  ): Promise<{ taken: Map<string, Measured>; failed: Map<string, Error> }> => {
    const taken = new Map<string, Measured>();
    const failed = new Map<string, Error>();
    for (let pass = 1; pass <= RUNS; pass += 1) {
      options.onPass?.(pass);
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
    }
    return { taken, failed };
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
  let first: { taken: Map<string, Measured>; failed: Map<string, Error> };
  let second: { taken: Map<string, Measured>; failed: Map<string, Error> };
  try {
    first = await measureRound(options.pages);
    const slow = options.pages.filter((target) => {
      const measured = first.taken.get(target.id);
      return (
        measured !== undefined &&
        !first.failed.has(target.id) &&
        judge(target, measured).confirmable
      );
    });
    second = slow.length === 0 ? { taken: new Map(), failed: new Map() } : await measureRound(slow);
  } finally {
    await Promise.all([...serving.values()].map((started) => started.close()));
  }
  const outcomes: PageOutcome[] = [];
  const violations: string[] = [];
  const recovered: MeasureResult["recovered"][number][] = [];
  const measurements: Measurement[] = [];
  for (const target of options.pages) {
    const failure = first.failed.get(target.id) ?? second.failed.get(target.id);
    const earlier = first.taken.get(target.id);
    const measured = second.taken.get(target.id) ?? earlier;
    if (failure !== undefined || measured === undefined || earlier === undefined) {
      const error = failure ?? new Error("The page was not measured");
      violations.push(`${target.id}: ${error.message}`);
      options.onPage?.(target, error);
      continue;
    }
    const outcome = judge(target, measured);
    const firstOutcome = measured === earlier ? undefined : judge(target, earlier);
    if (options.out !== undefined) {
      keep(options.out, target, measured.reports, outcome.violations.length > 0);
    }
    measurements.push({
      page: target.id,
      medians: outcome.medians,
      runs: measured.reports.map((report) => report.summary),
      ...(firstOutcome === undefined
        ? {}
        : {
            firstMeasurement: {
              medians: firstOutcome.medians,
              runs: earlier.reports.map((report) => report.summary),
            },
          }),
    });
    outcomes.push(outcome);
    violations.push(...outcome.violations);
    if (firstOutcome !== undefined && outcome.violations.length === 0) {
      recovered.push({
        page: target.id,
        violations: firstOutcome.violations,
        runs: firstOutcome.runs,
      });
    }
    options.onPage?.(target, outcome);
  }
  if (options.out !== undefined) {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(
      join(options.out, "measurements.json"),
      `${JSON.stringify(measurements, null, 2)}\n`,
    );
  }
  return { outcomes, violations, recovered };
}
