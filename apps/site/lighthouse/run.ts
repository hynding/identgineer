import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { budgetFor, excludedAuditsFor } from "./budgets.ts";
import { chromiumPath } from "./chromium-path.ts";
import { describeRuns } from "./describe-runs.ts";
import { RUNS, type PageOutcome } from "./evaluate.ts";
import { measureOnce } from "./measure.ts";
import { measurePages } from "./measure-pages.ts";
import { SHARDS, shardProblems, shardTargets, targets, type Target } from "./targets.ts";

/**
 * Measures the built site with Lighthouse and judges every page by its budgets.
 *
 *   node lighthouse/run.ts                   every page, three runs each
 *   node lighthouse/run.ts --shard 2         the pages of one shard (see targets.ts)
 *   node lighthouse/run.ts --only /docs/     the named pages only (repeat the flag for more)
 *   node lighthouse/run.ts --out <folder>    where the reports go (default lighthouse-reports/)
 *   node lighthouse/run.ts --list            name the pages, and measure nothing
 *   node lighthouse/run.ts --check           check that every page is in exactly one shard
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

function selected(options: Options): readonly Target[] {
  const shard = options.shard === "all" ? targets() : shardTargets(options.shard);
  const chosen =
    options.only.length === 0 ? shard : shard.filter((target) => options.only.includes(target.id));
  const unknown = options.only.filter((page) => !chosen.some((target) => target.id === page));
  if (unknown.length > 0) throw new Error(`Not among the pages to measure: ${unknown.join(", ")}`);
  return chosen;
}

function checkShards(): number {
  const parts = Object.fromEntries(
    SHARDS.map((shard) => [shard, shardTargets(shard).map((target) => target.id)]),
  );
  const problems = shardProblems(
    targets().map((target) => target.id),
    parts,
  );
  for (const problem of problems) console.error(problem);
  const sizes = Object.entries(parts).map(([shard, held]) => `${shard} ${String(held.length)}`);
  console.log(`${String(targets().length)} pages in shards ${sizes.join(", ")}`);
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
    `requests ${String(requestCount)}`,
  ].join("  ");
  return result.violations.length === 0 ? line : `${line}\n${describeRuns(result.runs)}`;
}

async function main(args: readonly string[]): Promise<number> {
  const options = parseArguments(args);
  if (options.check) return checkShards();
  const pages = selected(options);
  if (options.list) {
    for (const page of pages) console.log(page.id);
    return 0;
  }
  const chromePath = chromiumPath();
  const www = join(SITE, "www");
  if (!existsSync(www)) throw new Error("apps/site/www is missing. Run the site's build first.");
  const { violations, recovered } = await measurePages({
    www,
    pages,
    measureOnce: (url) => measureOnce(url, chromePath),
    onPass: (pass) => {
      console.log(`Pass ${String(pass)} of ${String(RUNS)} over ${String(pages.length)} pages`);
    },
    out: options.out,
    budgetFor,
    excludedAuditsFor,
    onPage: (page, result) => {
      console.log(describe(page, result));
    },
  });
  for (const page of recovered) {
    console.error(
      `RECOVERED ${page.page}: the first measurement broke ${page.violations.join("; ")}, and the second, taken after the others, did not.\n${describeRuns(page.runs)}`,
    );
  }
  for (const violation of violations) console.error(violation);
  console.log(
    violations.length === 0
      ? `Every one of the ${String(pages.length)} pages is within its budgets.`
      : `${String(violations.length)} budgets broken.`,
  );
  return violations.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
