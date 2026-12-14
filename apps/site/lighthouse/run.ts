import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { budgetFor, excludedAuditsFor } from "./budgets.ts";
import { describeCalibrations, startCalibration } from "./calibration.ts";
import { chromiumPath } from "./chromium-path.ts";
import { describeRuns } from "./describe-runs.ts";
import { RUNS, type Budget, type PageOutcome } from "./evaluate.ts";
import { measureOnce, type RunReport } from "./measure.ts";
import { measurePages, type MeasureResult } from "./measure-pages.ts";
import { SHARDS, shardProblems, shardTargets, targets, type Target } from "./targets.ts";

/**
 * Measures the built site with Lighthouse and judges every page by its budgets.
 *
 *   node lighthouse/run.ts                   every page, five runs each
 *   node lighthouse/run.ts --shard 2         the pages of one shard (see targets.ts)
 *   node lighthouse/run.ts --only /docs/     the named pages only (repeat the flag for more)
 *   node lighthouse/run.ts --out <folder>    where the reports go (default lighthouse-reports/)
 *   node lighthouse/run.ts --list            name the pages, and measure nothing
 *   node lighthouse/run.ts --check           check that every page is in exactly one shard
 *
 * The exit code is 0 when every page is within its budgets and 1 when any is not. In a GitHub
 * Actions job (`GITHUB_ACTIONS`), each broken budget is an error annotation and each page that
 * needed a second measurement a warning, and both go to the job's summary (`GITHUB_STEP_SUMMARY`).
 */
const SITE = fileURLToPath(new URL("..", import.meta.url));

interface Options {
  readonly shard: string;
  readonly out: string;
  readonly only: readonly string[];
  readonly list: boolean;
  readonly check: boolean;
}

export function parseArguments(args: readonly string[]): Options {
  const options = {
    shard: "all",
    out: join(SITE, "lighthouse-reports"),
    only: [] as string[],
    list: false,
    check: false,
  };
  const value = (index: number): string => {
    const found = args[index];
    if (found === undefined) throw new Error(`${String(args[index - 1])} needs a value`);
    return found;
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--shard") options.shard = value(++index);
    else if (flag === "--out") options.out = value(++index);
    else if (flag === "--only") options.only.push(value(++index));
    else if (flag === "--list") options.list = true;
    else if (flag === "--check") options.check = true;
    else throw new Error(`Unknown argument ${String(flag)}`);
  }
  return options;
}

/** What the run measures and how, and where it speaks: the site's, unless a test gives its own. */
export interface RunContext {
  readonly www: string;
  readonly targets: () => readonly Target[];
  readonly shardTargets: (shard: string) => readonly Target[];
  readonly budgetFor: (page: string) => Budget;
  readonly excludedAuditsFor: (page: string) => readonly string[];
  readonly measureOnce: (url: string) => Promise<RunReport>;
  /** Whether each measurement is calibrated on the calibration page (`calibration.ts`). */
  readonly calibrated: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
}

function siteContext(): RunContext {
  let chromePath: string | undefined;
  return {
    www: join(SITE, "www"),
    targets,
    shardTargets,
    budgetFor,
    excludedAuditsFor,
    measureOnce: (url) => {
      chromePath ??= chromiumPath();
      return measureOnce(url, chromePath);
    },
    calibrated: true,
    env: process.env,
    log: (line) => {
      console.log(line);
    },
    error: (line) => {
      console.error(line);
    },
  };
}

function selected(options: Options, context: RunContext): readonly Target[] {
  const shard = options.shard === "all" ? context.targets() : context.shardTargets(options.shard);
  const chosen =
    options.only.length === 0 ? shard : shard.filter((target) => options.only.includes(target.id));
  const unknown = options.only.filter((page) => !chosen.some((target) => target.id === page));
  if (unknown.length > 0) throw new Error(`Not among the pages to measure: ${unknown.join(", ")}`);
  return chosen;
}

function checkShards(context: RunContext): number {
  const parts = Object.fromEntries(
    SHARDS.map((shard) => [shard, context.shardTargets(shard).map((target) => target.id)]),
  );
  const problems = shardProblems(
    context.targets().map((target) => target.id),
    parts,
  );
  for (const problem of problems) context.error(problem);
  const sizes = Object.entries(parts).map(([shard, held]) => `${shard} ${String(held.length)}`);
  context.log(`${String(context.targets().length)} pages in shards ${sizes.join(", ")}`);
  return problems.length === 0 ? 0 : 1;
}

function describe(page: Target, result: PageOutcome | Error): string {
  if (result instanceof Error) return `FAIL ${page.id}: ${result.message}`;
  const { scores, metrics, bytes, requestCount } = result.medians;
  const points = [
    scores.performance,
    scores.accessibility,
    scores["best-practices"],
    scores.seo,
  ].map((score) => (score * 100).toFixed(0).padStart(3));
  const status = result.violations.length === 0 ? "ok  " : "FAIL";
  const line = [
    `${status} ${page.id.padEnd(46)}${points.join("")}`,
    `LCP ${metrics.largestContentfulPaintMs.toFixed(0)} ms`,
    `TBT ${metrics.totalBlockingTimeMs.toFixed(0)} ms`,
    `CLS ${metrics.cumulativeLayoutShift.toFixed(3)}`,
    `JS ${String(bytes.javascript)}`,
    `CSS ${String(bytes.css)}`,
    `font ${String(bytes.font)}`,
    `image ${String(bytes.image)}`,
    `document ${String(bytes.document)}`,
    `requests ${String(requestCount)}`,
  ].join("  ");
  return result.violations.length === 0 ? line : `${line}\n${describeRuns(result.runs)}`;
}

/** A message as a workflow command's data: GitHub ends it at a line break unless it is escaped. */
function commandData(text: string): string {
  return text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function recoveredText(page: MeasureResult["recovered"][number]): string {
  const said = page.earlier.map((earlier, index) => {
    const machine =
      earlier.calibrations.length === 0 ? "" : ` (${describeCalibrations(earlier.calibrations)})`;
    return `measurement ${String(index + 1)} broke ${earlier.violations.join("; ")}${machine}`;
  });
  return `${page.page} was measured ${String(page.earlier.length + 1)} times and is judged by the last, which is within its budgets: ${said.join("; ")}`;
}

/** What GitHub shows of the run: annotations on the job, and its summary. */
function reportToGitHub(result: MeasureResult, pages: number, context: RunContext): void {
  if (context.env.GITHUB_ACTIONS === "true") {
    for (const page of result.recovered) {
      context.log(`::warning title=Lighthouse measured again::${commandData(recoveredText(page))}`);
    }
    for (const violation of result.violations) {
      context.log(`::error title=Lighthouse budget::${commandData(violation)}`);
    }
  }
  const file = context.env.GITHUB_STEP_SUMMARY;
  if (file === undefined || file === "") return;
  const lines = [
    "### Lighthouse",
    "",
    result.violations.length === 0
      ? `Every one of the ${String(pages)} pages is within its budgets.`
      : `${String(result.violations.length)} budgets broken over ${String(pages)} pages.`,
    "",
    ...result.violations.map((violation) => `- ${violation}`),
    ...(result.recovered.length === 0
      ? []
      : ["", "Measured again, and within budgets in the last measurement:", ""]),
    ...result.recovered.map((page) => `- ${recoveredText(page)}`),
    "",
  ];
  appendFileSync(file, `${lines.join("\n")}\n`);
}

export async function main(
  args: readonly string[],
  context: RunContext = siteContext(),
): Promise<number> {
  const options = parseArguments(args);
  if (options.check) return checkShards(context);
  const pages = selected(options, context);
  if (options.list) {
    for (const page of pages) context.log(page.id);
    return 0;
  }
  if (!existsSync(context.www)) {
    throw new Error(`${context.www} is missing. Run the site's build first.`);
  }
  const calibration = context.calibrated ? await startCalibration(context.measureOnce) : undefined;
  let result: MeasureResult;
  try {
    result = await measurePages({
      www: context.www,
      pages,
      measureOnce: context.measureOnce,
      ...(calibration === undefined ? {} : { calibrate: calibration.calibrate }),
      onPass: (pass, measurement, count) => {
        const again = measurement === 1 ? "" : `Measurement ${String(measurement)}: `;
        context.log(`${again}Pass ${String(pass)} of ${String(RUNS)} over ${String(count)} pages`);
      },
      out: options.out,
      budgetFor: context.budgetFor,
      excludedAuditsFor: context.excludedAuditsFor,
      onPage: (page, outcome) => {
        context.log(describe(page, outcome));
      },
    });
  } finally {
    await calibration?.close();
  }
  result.calibrations.forEach((calibrations, index) => {
    context.log(`Measurement ${String(index + 1)}: ${describeCalibrations(calibrations)}`);
  });
  for (const page of result.recovered) {
    context.error(`RECOVERED ${recoveredText(page)}`);
    for (const earlier of page.earlier) context.error(describeRuns(earlier.runs));
  }
  for (const violation of result.violations) context.error(violation);
  context.log(
    result.violations.length === 0
      ? `Every one of the ${String(pages.length)} pages is within its budgets.`
      : `${String(result.violations.length)} budgets broken.`,
  );
  reportToGitHub(result, pages.length, context);
  return result.violations.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
