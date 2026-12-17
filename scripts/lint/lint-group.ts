// One group of the lint (see groups.ts), run by run.ts in a process of its own. It prints what
// ESLint found, and sends run.ts the counts and its own peak memory.
import { ESLint } from "eslint";
import type { LintGroup, LintPeak } from "./groups.ts";

export interface GroupOutcome {
  readonly peak: LintPeak;
  readonly errors: number;
}

const started = performance.now();
const [given, mode] = process.argv.slice(2);
if (given === undefined || process.send === undefined) {
  console.error("lint-group.ts is run by run.ts");
  process.exit(2);
}
const group = JSON.parse(given) as LintGroup;
const fix = mode === "--fix";
const eslint = new ESLint({
  ignorePatterns: [...group.ignorePatterns],
  errorOnUnmatchedPattern: false,
  fix,
});
const results = await eslint.lintFiles([...group.patterns]);
if (fix) await ESLint.outputFixes(results);
const formatter = await eslint.loadFormatter("stylish");
const report = await formatter.format(results);
if (report !== "") process.stdout.write(report);
const outcome: GroupOutcome = {
  peak: {
    group: group.name,
    files: results.length,
    peakMiB: process.resourceUsage().maxRSS / 1024,
    seconds: (performance.now() - started) / 1000,
  },
  errors: results.reduce((sum, result) => sum + result.errorCount + result.fatalErrorCount, 0),
};
process.send(outcome, () => {
  process.disconnect();
});
