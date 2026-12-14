import type { PackedFile, Problem } from "./problem.ts";

export interface AllowedPattern {
  readonly glob: string;
  readonly minCount: number;
  readonly maxCount: number;
  readonly maxBytes: number;
}

export interface Allowlist {
  readonly limits: { readonly packedBytes: number; readonly unpackedBytes: number };
  readonly patterns: readonly AllowedPattern[];
  /** Every file that no pattern covers, sorted. */
  readonly files: readonly string[];
}

const RULE = "allowlist";
const LIMIT_NAMES = { "packed-bytes": "packedBytes", "unpacked-bytes": "unpackedBytes" } as const;

function lineError(source: string, line: number, reason: string): Error {
  return new Error(`${source}:${String(line)}: ${reason}`);
}

function wholeNumber(source: string, line: number, text: string | undefined): number {
  if (text === undefined || !/^\d+$/.test(text)) {
    throw lineError(source, line, `expected a whole number, found ${JSON.stringify(text)}`);
  }
  return Number(text);
}

/**
 * The format is line based so that a change to it reads as a diff: `limit <name> <bytes>`,
 * `pattern <glob> <min files> <max files> <max bytes>` for files whose names carry a hash, and
 * every other line is one file, in sorted order.
 */
export function parseAllowlist(text: string, source: string): Allowlist {
  const limits: Partial<Record<"packedBytes" | "unpackedBytes", number>> = {};
  const patterns: AllowedPattern[] = [];
  const files: string[] = [];
  text.split("\n").forEach((raw, index) => {
    const line = index + 1;
    const content = raw.trim();
    if (content === "" || content.startsWith("#")) return;
    const [word, ...rest] = content.split(/\s+/);
    if (word === "limit") {
      const key = LIMIT_NAMES[rest[0] as keyof typeof LIMIT_NAMES];
      if (!(rest[0] !== undefined && rest[0] in LIMIT_NAMES)) {
        throw lineError(source, line, `unknown limit ${JSON.stringify(rest[0])}`);
      }
      limits[key] = wholeNumber(source, line, rest[1]);
    } else if (word === "pattern") {
      const [glob, min, max, bytes] = rest;
      if (glob === undefined) throw lineError(source, line, "a pattern needs a glob");
      patterns.push({
        glob,
        minCount: wholeNumber(source, line, min),
        maxCount: wholeNumber(source, line, max),
        maxBytes: wholeNumber(source, line, bytes),
      });
    } else {
      const previous = files.at(-1);
      if (previous !== undefined && content === previous) {
        throw lineError(source, line, `${content} is listed twice`);
      }
      if (previous !== undefined && content < previous) {
        throw lineError(source, line, `${content} is out of order: the listing must be sorted`);
      }
      files.push(content);
    }
  });
  if (limits.packedBytes === undefined || limits.unpackedBytes === undefined) {
    throw new Error(`${source}: needs "limit packed-bytes" and "limit unpacked-bytes" lines`);
  }
  return {
    limits: { packedBytes: limits.packedBytes, unpackedBytes: limits.unpackedBytes },
    patterns,
    files,
  };
}

export function formatAllowlist(allowlist: Allowlist, header: string): string {
  return [
    header,
    `limit packed-bytes ${String(allowlist.limits.packedBytes)}`,
    `limit unpacked-bytes ${String(allowlist.limits.unpackedBytes)}`,
    ...allowlist.patterns.map(
      ({ glob, minCount, maxCount, maxBytes }) =>
        `pattern ${glob} ${String(minCount)} ${String(maxCount)} ${String(maxBytes)}`,
    ),
    ...allowlist.files,
    "",
  ].join("\n");
}

const HASH_TOKENS: Readonly<Record<string, string>> = {
  // The eight characters of a rollup chunk hash, which is base64url.
  "{hash}": "[A-Za-z0-9_-]{8}",
  // The eight hexadecimal characters Stencil puts in the name of a lazy bundle.
  "{hex}": "[0-9a-f]{8}",
};

/**
 * `*` stands for any characters inside one folder, so a pattern never reaches into a subfolder;
 * `{hash}` and `{hex}` stand for a build hash of exactly the length the build writes, so that a
 * file merely named like a chunk is not let through.
 */
function globToRegExp(glob: string): RegExp {
  const source = glob
    .split(/(\{hash\}|\{hex\}|\*)/)
    .map((part) =>
      part === "*" ? "[^/]*" : (HASH_TOKENS[part] ?? part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")),
    )
    .join("");
  return new RegExp(`^${source}$`);
}

function patternOf(patterns: readonly AllowedPattern[], path: string): AllowedPattern | undefined {
  return patterns.find((pattern) => globToRegExp(pattern.glob).test(path));
}

export function compareWithAllowlist(
  files: readonly PackedFile[],
  packedBytes: number,
  allowlist: Allowlist,
): Problem[] {
  const problems: Problem[] = [];
  const listed = new Set(allowlist.files);
  const present = new Set(files.map((file) => file.path));
  const matched = new Map<AllowedPattern, PackedFile[]>();

  for (const file of files) {
    const pattern = patternOf(allowlist.patterns, file.path);
    if (pattern !== undefined) {
      matched.set(pattern, [...(matched.get(pattern) ?? []), file]);
    } else if (!listed.has(file.path)) {
      problems.push({
        rule: RULE,
        message: `unexpected file in the tarball: ${file.path} (not in the allowlist)`,
      });
    }
  }
  for (const path of allowlist.files) {
    if (!present.has(path)) {
      problems.push({
        rule: RULE,
        message: `file missing from the tarball: ${path} (listed in the allowlist)`,
      });
    }
  }
  for (const pattern of allowlist.patterns) {
    const found = matched.get(pattern) ?? [];
    const bytes = found.reduce((sum, file) => sum + file.bytes, 0);
    const noun = (count: number) => `${String(count)} file${count === 1 ? "" : "s"}`;
    if (found.length < pattern.minCount) {
      problems.push({
        rule: RULE,
        message: `${noun(found.length)} match${found.length === 1 ? "es" : ""} ${pattern.glob}, fewer than the ${String(pattern.minCount)} the allowlist expects`,
      });
    }
    if (found.length > pattern.maxCount) {
      problems.push({
        rule: RULE,
        message: `${noun(found.length)} match ${pattern.glob}, more than the ${String(pattern.maxCount)} the allowlist allows`,
      });
    }
    if (bytes > pattern.maxBytes) {
      problems.push({
        rule: RULE,
        message: `the files matching ${pattern.glob} are ${String(bytes)} bytes, more than the ${String(pattern.maxBytes)} the allowlist allows`,
      });
    }
  }
  if (packedBytes > allowlist.limits.packedBytes) {
    problems.push({
      rule: "size",
      message: `the tarball is ${String(packedBytes)} bytes, more than the ${String(allowlist.limits.packedBytes)} its allowlist allows`,
    });
  }
  const unpackedBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (unpackedBytes > allowlist.limits.unpackedBytes) {
    problems.push({
      rule: "size",
      message: `the files are ${String(unpackedBytes)} bytes unpacked, more than the ${String(allowlist.limits.unpackedBytes)} their allowlist allows`,
    });
  }
  return problems;
}

/** The allowlist of a tarball as it is now: its limits and patterns stay, its file list is rebuilt. */
export function updateAllowlist(allowlist: Allowlist, files: readonly PackedFile[]): Allowlist {
  const uncovered = files
    .map((file) => file.path)
    .filter((path) => patternOf(allowlist.patterns, path) === undefined);
  return { ...allowlist, files: [...new Set(uncovered)].sort(compareCodePoints) };
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The limit that is allowed for a size: a quarter more, to the next thousand bytes, so growth is a decision. */
export function limitWithMargin(bytes: number): number {
  return Math.ceil((bytes * 1.25) / 1000) * 1000;
}

/** The allowlist of a package that has none: its limits from what its tarball holds, and nothing listed. */
export function newAllowlist(packedBytes: number, files: readonly PackedFile[]): Allowlist {
  const unpacked = files.reduce((sum, file) => sum + file.bytes, 0);
  return {
    limits: { packedBytes: limitWithMargin(packedBytes), unpackedBytes: limitWithMargin(unpacked) },
    patterns: [],
    files: [],
  };
}
