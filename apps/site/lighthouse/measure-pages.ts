import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { startStaticServer } from "../scripts/static-server.ts";
import { buildWithBackend } from "./backend-build.ts";
import { checkPage, median, type Budget, type PageOutcome } from "./evaluate.ts";
import { startFakeCms } from "./fake-cms.ts";
import { measureRuns, type RunReport } from "./measure.ts";
import type { RunSummary } from "./summary.ts";
import { slugOf, type Target } from "./targets.ts";

export interface MeasureOptions {
  /** The built site, served as it is deployed. */
  readonly www: string;
  readonly pages: readonly Target[];
  readonly chromePath: string;
  /** Where each page's report and the measurements are written; nothing is written without it. */
  readonly out?: string;
  readonly budgetFor: (page: string) => Budget;
  readonly excludedAuditsFor: (page: string) => readonly string[];
  /** Called with each page's outcome as it is judged, or with the error that kept it from being measured. */
  readonly onPage?: (page: Target, result: PageOutcome | Error) => void;
}

export interface MeasureResult {
  readonly outcomes: readonly PageOutcome[];
  /** Every way a page broke its budgets or was measured wrongly, each naming the page. */
  readonly violations: readonly string[];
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

function keep(out: string, target: Target, reports: readonly RunReport[]): void {
  const folder = join(out, slugOf(target));
  mkdirSync(folder, { recursive: true });
  const typical = typicalRun(reports);
  if (typical === undefined) return;
  writeFileSync(join(folder, "report.json"), typical.json);
  writeFileSync(join(folder, "report.html"), typical.html);
}

/**
 * Measures each page three times on a local server of the build, judges it by its budgets, and
 * keeps the report of its typical run. A page that cannot be measured is a violation like any
 * other, so the rest are still measured and every problem is reported at once.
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
  const outcomes: PageOutcome[] = [];
  const violations: string[] = [];
  const measurements: { page: string; medians: PageOutcome["medians"]; runs: RunSummary[] }[] = [];
  try {
    for (const target of options.pages) {
      try {
        const { origin, origins } = await served(target.build);
        const reports = await measureRuns(`${origin}${target.path}`, options.chromePath);
        const runs = reports.map((report) => report.summary);
        const outcome = checkPage({
          page: target.id,
          expectedUrl: `${origin}${target.path}`,
          origins,
          runs,
          budget: options.budgetFor(target.id),
          excludedAudits: options.excludedAuditsFor(target.id),
        });
        if (options.out !== undefined) keep(options.out, target, reports);
        measurements.push({ page: target.id, medians: outcome.medians, runs });
        outcomes.push(outcome);
        violations.push(...outcome.violations);
        options.onPage?.(target, outcome);
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        violations.push(`${target.id}: ${failure.message}`);
        options.onPage?.(target, failure);
      }
    }
  } finally {
    await Promise.all([...serving.values()].map((started) => started.close()));
  }
  if (options.out !== undefined) {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(
      join(options.out, "measurements.json"),
      `${JSON.stringify(measurements, null, 2)}\n`,
    );
  }
  return { outcomes, violations };
}
