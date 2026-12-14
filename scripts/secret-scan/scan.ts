// The repository's secret scan: every tracked file, and every line the commits of a pull request
// add, against the rules of ./rules.ts. A deliberate fake is let through only by an entry of the
// allowlist that names its file, its rule, the SHA-256 of its line and why it is there, so an entry
// hides that line and nothing else in the file.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { findSecrets, SECRET_RULES } from "./rules.ts";

export const ALLOWLIST_PATH = "scripts/secret-scan/allowlist.json";

/** A file whose first bytes hold a NUL is binary, as git decides it. */
const BINARY_PROBE_BYTES = 8000;

/** Git's empty tree, the parent a root commit is compared with. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export interface Finding {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly rule: string;
  readonly kind: string;
  /** The SHA-256 of the line without its surrounding space: what an allowlist entry names. */
  readonly lineHash: string;
  /** The commit that added the line, when the scan read commits. */
  readonly commit?: string;
}

export interface AllowlistEntry {
  readonly path: string;
  readonly rule: string;
  readonly reason: string;
  readonly lines: readonly string[];
}

export function lineHash(line: string): string {
  return createHash("sha256").update(line.trim()).digest("hex");
}

function scanLine(path: string, line: string, number: number): Finding[] {
  return findSecrets(line)
    .sort((a, b) => a.column - b.column)
    .map(({ rule, kind, column }) => ({
      path,
      line: number,
      column,
      rule,
      kind,
      lineHash: lineHash(line),
    }));
}

export function scanContent(path: string, content: string): Finding[] {
  if (content.slice(0, BINARY_PROBE_BYTES).includes("\0")) return [];
  return content.split("\n").flatMap((line, index) => scanLine(path, line, index + 1));
}

function git(root: string, args: readonly string[]): string {
  const run = spawnSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
  return run.stdout;
}

/** Every file git tracks, as it is in the working tree. */
export function scanTree(root: string): Finding[] {
  return git(root, ["ls-files", "-z"])
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)))
    .flatMap((path) => scanContent(path, readFileSync(join(root, path), "utf8")));
}

/** The lines a diff adds, by file and line number in the new file. */
function addedLines(diff: string): { path: string; line: number; text: string }[] {
  const added: { path: string; line: number; text: string }[] = [];
  let path: string | undefined;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const target = line.slice(4);
      path = target === "/dev/null" ? undefined : target.replace(/^"?b\//, "").replace(/"$/, "");
    } else if (line.startsWith("@@ ")) {
      next = Number(/\+(\d+)/.exec(line)?.[1] ?? "0");
    } else if (line.startsWith("+") && path !== undefined) {
      added.push({ path, line: next, text: line.slice(1) });
      next += 1;
    }
  }
  return added;
}

/**
 * Every line each commit after `base` up to `head` adds, so a secret one commit adds and a later one
 * removes is still found: it stays in the history. A merge is compared with its first parent.
 */
export function scanCommits(root: string, base: string, head: string): Finding[] {
  const commits = git(root, ["rev-list", "--reverse", `${base}..${head}`])
    .split("\n")
    .filter(Boolean);
  return commits.flatMap((commit) => {
    const parent = git(root, ["rev-list", "--parents", "-n", "1", commit]).trim().split(" ")[1];
    const diff = git(root, [
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--no-renames",
      "--unified=0",
      parent ?? EMPTY_TREE,
      commit,
    ]);
    return addedLines(diff).flatMap(({ path, line, text }) =>
      scanLine(path, text, line).map((finding) => ({ ...finding, commit })),
    );
  });
}

const RULE_IDS = new Set(SECRET_RULES.map((rule) => rule.id));
const ENTRY_FIELDS = ["path", "rule", "reason", "lines"];

function checkedEntry(value: unknown, index: number): AllowlistEntry {
  const where = `allowlist entry ${String(index + 1)}`;
  if (typeof value !== "object" || value === null) throw new Error(`${where} is not an object`);
  const entry = value as Record<string, unknown>;
  for (const field of Object.keys(entry)) {
    if (!ENTRY_FIELDS.includes(field)) throw new Error(`${where}: unknown field ${field}`);
  }
  const { path, rule, reason, lines } = entry;
  if (
    typeof path !== "string" ||
    path === "" ||
    isAbsolute(path) ||
    normalize(path) !== path ||
    path.startsWith("..")
  ) {
    throw new Error(`${where}: the path must be a file of the repository, relative to its root`);
  }
  if (typeof rule !== "string" || !RULE_IDS.has(rule)) {
    throw new Error(`${where} (${path}): unknown rule ${String(rule)}`);
  }
  if (typeof reason !== "string" || reason.trim().length < 20) {
    throw new Error(`${where} (${path}): the reason must say why the value is not a credential`);
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error(`${where} (${path}): name at least one line`);
  }
  for (const hash of lines) {
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) {
      throw new Error(`${where} (${path}): each line is the SHA-256 of its text, in hex`);
    }
  }
  return { path, rule, reason, lines: lines as string[] };
}

export function parseAllowlist(text: string): AllowlistEntry[] {
  const parsed = JSON.parse(text) as { entries?: unknown };
  if (!Array.isArray(parsed.entries)) throw new Error("the allowlist has no entries list");
  const entries = parsed.entries.map(checkedEntry);
  const seen = new Set<string>();
  for (const { path, rule } of entries) {
    const key = `${path} ${rule}`;
    if (seen.has(key)) throw new Error(`the allowlist names ${key} twice`);
    seen.add(key);
  }
  return entries;
}

/** The repository's allowlist; none when the file is absent. */
export function readAllowlist(root: string): AllowlistEntry[] {
  const file = join(root, ALLOWLIST_PATH);
  return existsSync(file) ? parseAllowlist(readFileSync(file, "utf8")) : [];
}

/** What the allowlist lets through is dropped; what it names and nothing matched is reported too. */
export function applyAllowlist(
  findings: readonly Finding[],
  allowlist: readonly AllowlistEntry[],
): { reported: Finding[]; unused: string[] } {
  const used = new Set<string>();
  const reported = findings.filter((finding) => {
    const entry = allowlist.find(
      ({ path, rule }) => path === finding.path && rule === finding.rule,
    );
    if (entry?.lines.includes(finding.lineHash) !== true) return true;
    used.add(`${entry.path} ${entry.rule}`);
    used.add(`${entry.path} ${entry.rule} ${finding.lineHash}`);
    return false;
  });
  const unused = allowlist.flatMap(({ path, rule, lines }) => {
    if (!used.has(`${path} ${rule}`)) return [`${path} ${rule}`];
    return lines
      .filter((hash) => !used.has(`${path} ${rule} ${hash}`))
      .map((hash) => `${path} ${rule} ${hash}`);
  });
  return { reported, unused };
}
