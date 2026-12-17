// The workspace's lint, as `pnpm lint` runs it: ESLint over every file the configuration takes,
// one group in a process of its own (see groups.ts), and each group's peak memory said after it.
//   node scripts/lint/run.ts          lint
//   node scripts/lint/run.ts --fix    lint, and write ESLint's fixes
// It exits 1 when ESLint reports an error or a group's process fails.
import { fork, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  describePeak,
  lintGroups,
  PEAK_WARNING_MIB,
  peakWarning,
  type LintGroup,
  type LintPeak,
} from "./groups.ts";
import type { GroupOutcome } from "./lint-group.ts";

const CHILD = fileURLToPath(new URL("./lint-group.ts", import.meta.url));

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--fix")) {
  console.error("usage: run.ts [--fix]");
  process.exit(2);
}

function trackedFiles(): string[] {
  const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  });
  if (listed.status !== 0) {
    console.error("run it inside a git checkout");
    process.exit(2);
  }
  return listed.stdout.split("\n").filter((file) => file !== "");
}

function lintInChild(group: LintGroup): Promise<GroupOutcome | undefined> {
  return new Promise((resolve) => {
    let outcome: GroupOutcome | undefined;
    const child = fork(CHILD, [JSON.stringify(group), ...args], { stdio: "inherit" });
    child.on("message", (message) => {
      outcome = message as GroupOutcome;
    });
    child.on("exit", (code) => {
      resolve(code === 0 ? outcome : undefined);
    });
  });
}

const peaks: LintPeak[] = [];
let failed = false;
// One group after another, so the peak is the largest group's alone.
for (const group of lintGroups(trackedFiles())) {
  const outcome = await lintInChild(group);
  if (outcome === undefined) {
    console.error(`lint ${group.name}: the process failed`);
    failed = true;
    continue;
  }
  peaks.push(outcome.peak);
  if (outcome.errors > 0) failed = true;
}
for (const peak of peaks) {
  console.log(describePeak(peak));
  const warning = peakWarning(peak, PEAK_WARNING_MIB);
  if (warning !== undefined) {
    console.log(process.env.GITHUB_ACTIONS === "true" ? `::warning::${warning}` : warning);
  }
}
process.exit(failed ? 1 : 0);
