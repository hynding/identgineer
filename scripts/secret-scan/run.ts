// The secret scan as CI runs it, from the root of a checkout:
//   node scripts/secret-scan/run.ts                          every tracked file
//   node scripts/secret-scan/run.ts --commits <base> <head>  every line the commits after base add
// It exits 1 when it finds a credential the allowlist does not name, or an allowlist entry that hides
// nothing, and 2 when it is used wrongly. It prints where each finding is and the SHA-256 of its line
// (what an allowlist entry names), never the line itself.
import { spawnSync } from "node:child_process";
import {
  ALLOWLIST_PATH,
  applyAllowlist,
  readAllowlist,
  scanCommits,
  scanTree,
  type Finding,
} from "./scan.ts";

const FULL_COMMIT = /^[0-9a-f]{40}$/;

function usage(message: string): never {
  console.error(`${message}\nusage: run.ts [--commits <base commit> <head commit>]`);
  process.exit(2);
}

function repositoryRoot(): string {
  const run = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (run.status !== 0) usage("run it inside a git checkout");
  return run.stdout.trim();
}

function describe(finding: Finding): string {
  const at = finding.commit === undefined ? "" : ` (added by ${finding.commit})`;
  return `${finding.path}:${String(finding.line)}:${String(finding.column)}: looks like a secret (${finding.kind})${at} [${finding.rule}; line ${finding.lineHash}]`;
}

const args = process.argv.slice(2);
let range: { base: string; head: string } | undefined;
if (args.length > 0) {
  const [flag, base, head] = args;
  if (flag !== "--commits" || args.length !== 3) usage("unknown arguments");
  if (
    base === undefined ||
    head === undefined ||
    !FULL_COMMIT.test(base) ||
    !FULL_COMMIT.test(head)
  ) {
    usage("--commits takes two full commit ids (40 hexadecimal digits)");
  }
  range = { base, head };
}

const root = repositoryRoot();
const allowlist = readAllowlist(root);
const findings = range === undefined ? scanTree(root) : scanCommits(root, range.base, range.head);
const { reported, unused } = applyAllowlist(findings, allowlist);
for (const finding of reported) console.log(describe(finding));
// A commit's lines are a part of the tree's history, so only a scan of the tree judges what is stale.
const stale = range === undefined ? unused : [];
for (const entry of stale) console.log(`${ALLOWLIST_PATH}: ${entry} hides nothing; remove it`);
if (reported.length > 0 || stale.length > 0) {
  console.log(
    `\nThe secret scan failed. Remove the credential (and revoke it: it is in the history now), or, for a deliberate fake, add the line to ${ALLOWLIST_PATH} with why it is not a credential.`,
  );
  process.exit(1);
}
console.log(
  range === undefined
    ? "secret scan: no credential in the tracked files"
    : `secret scan: no credential added by the commits after ${range.base}`,
);
