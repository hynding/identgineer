// The repository's secret scan: every tracked file, and every line the commits of a pull request
// add, against the rules of ./rules.ts. A deliberate fake is let through only by an entry of the
// allowlist that names its file, its rule, the SHA-256 of its line and why it is there, so an entry
// hides that line and nothing else in the file.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { findSecrets, SECRET_RULES } from "./rules.ts";

export const ALLOWLIST_PATH = "scripts/secret-scan/allowlist.json";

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

/**
 * Every line of a file, binary or not: a NUL would otherwise be a cheap way to hide a token, and the
 * rules only take runs of the characters credentials are made of, which a binary file seldom holds.
 */
export function scanContent(path: string, content: string): Finding[] {
  return content.split("\n").flatMap((line, index) => scanLine(path, line, index + 1));
}

function git(root: string, args: readonly string[]): string {
  const run = spawnSync("git", ["--literal-pathspecs", "-c", "core.quotePath=false", ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
  return run.stdout;
}

const GITLINK_MODE = "160000";

/**
 * Every file git tracks, as it is in the working tree; a symbolic link as the path it holds, never
 * the file it points to, which may be outside the repository. A submodule is refused by name: its
 * files are another repository's, to be scanned there.
 */
/** A file's text: UTF-16 when it starts with that encoding's byte order mark, UTF-8 otherwise. */
function decodeText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    // A trailing odd byte is half a character, which holds nothing to find.
    const even = bytes.subarray(2, bytes.length - (bytes.length % 2));
    return Buffer.from(even).swap16().toString("utf16le");
  }
  return bytes.toString("utf8");
}

export function scanTree(root: string): Finding[] {
  return git(root, ["ls-files", "-s", "-z"])
    .split("\0")
    .filter(Boolean)
    .flatMap((entry) => {
      const tab = entry.indexOf("\t");
      const mode = entry.slice(0, entry.indexOf(" "));
      const path = entry.slice(tab + 1);
      if (mode === GITLINK_MODE) {
        throw new Error(
          `${path} is a submodule, which the secret scan cannot read; scan it in its own repository`,
        );
      }
      const file = join(root, path);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (stat === undefined) return [];
      if (stat.isSymbolicLink()) return scanContent(path, readlinkSync(file, "utf8"));
      if (stat.isDirectory()) {
        throw new Error(`${path} is tracked as a file but is a directory in the working tree`);
      }
      return scanContent(path, decodeText(readFileSync(file)));
    });
}

/**
 * The lines a one-file diff adds, with their line numbers in the new file. Each hunk is read by the
 * counts its header gives, so no line of it is taken for a header, whatever it starts with.
 */
export function addedLines(diff: string): { line: number; text: string }[] {
  const added: { line: number; text: string }[] = [];
  let removing = 0;
  let adding = 0;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (removing === 0 && adding === 0) {
      const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (hunk !== null) {
        removing = Number(hunk[1] ?? "1");
        next = Number(hunk[2]);
        adding = Number(hunk[3] ?? "1");
      }
      continue;
    }
    if (line.startsWith("-")) removing -= 1;
    else if (line.startsWith("+")) {
      added.push({ line: next, text: line.slice(1) });
      next += 1;
      adding -= 1;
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
    const parent =
      git(root, ["rev-list", "--parents", "-n", "1", commit]).trim().split(" ")[1] ?? EMPTY_TREE;
    // Each file on its own, named by git with -z, so no name has to be read back out of a patch.
    const paths = git(root, [
      "diff",
      "--name-only",
      "-z",
      "--no-renames",
      "--diff-filter=d",
      parent,
      commit,
    ])
      .split("\0")
      .filter(Boolean);
    return paths.flatMap((path) => {
      const diff = git(root, [
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        "--text",
        "--unified=0",
        parent,
        commit,
        "--",
        path,
      ]);
      return addedLines(diff).flatMap(({ line, text }) =>
        scanLine(path, text, line).map((finding) => ({ ...finding, commit })),
      );
    });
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
