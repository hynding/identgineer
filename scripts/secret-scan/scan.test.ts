import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  ALLOWLIST_PATH,
  applyAllowlist,
  lineHash,
  parseAllowlist,
  readAllowlist,
  scanCommits,
  scanContent,
  scanTree,
  type AllowlistEntry,
} from "./scan.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const RUN = fileURLToPath(new URL("./run.ts", import.meta.url));
const TIMEOUT = 30_000;

// Put together when the test runs, so that no file of the repository holds a credential.
const repeatTo = (alphabet: string, length: number): string =>
  Array.from({ length }, (_, index) => alphabet[(index * 7) % alphabet.length] ?? "").join("");
const NPM_TOKEN = ["np", "m_", repeatTo("Zq3vK8pT1mX6rB0nW4yH9cL2dF7gJ5sA", 36)].join("");
const KEY_HEADER = ["-----BEGIN ", "OPENSSH PRIVATE KEY-----"].join("");
const PLANTED = `const registryToken = "${NPM_TOKEN}";`;

const LITTLE_ENDIAN_MARK = Buffer.from([0xff, 0xfe]);
const BIG_ENDIAN_MARK = Buffer.from([0xfe, 0xff]);
/** A UTF-16 file as an editor writes it: the byte order mark, then the text in that byte order. */
const utf16 = (text: string, order: "little" | "big"): Buffer =>
  order === "little"
    ? Buffer.concat([LITTLE_ENDIAN_MARK, Buffer.from(text, "utf16le")])
    : Buffer.concat([BIG_ENDIAN_MARK, Buffer.from(text, "utf16le").swap16()]);
/**
 * A file whose second line is the key header both read as bytes and read as UTF-16: the ASCII copy
 * sits inside the first UTF-16 line, and the UTF-16 copy after the first UTF-16 newline.
 */
function readTwice(): Buffer {
  const ascii = Buffer.concat([LITTLE_ENDIAN_MARK, Buffer.from(`\n${KEY_HEADER}\n`, "utf8")]);
  const aligned = ascii.length % 2 === 0 ? ascii : Buffer.concat([ascii, Buffer.from("x")]);
  return Buffer.concat([aligned, Buffer.from(`\n${KEY_HEADER}\n`, "utf16le")]);
}
/** A file that starts with a UTF-16 byte order mark but holds ASCII text after it. */
const markThenAscii = (mark: Buffer): Buffer =>
  Buffer.concat([mark, Buffer.from(`x ${NPM_TOKEN}\n`, "utf8")]);

const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

/** A repository of its own, with an author, so a commit needs no configuration of the machine's. */
function repository(): { root: string; commit: (files: Record<string, string | null>) => string } {
  const root = mkdtempSync(join(tmpdir(), "secret-scan-"));
  scratch.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Scan Test");
  git(root, "config", "user.email", "scan@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  const commit = (files: Record<string, string | null>): string => {
    for (const [path, content] of Object.entries(files)) {
      const absolute = join(root, path);
      if (content === null) {
        rmSync(absolute);
      } else {
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, content);
      }
    }
    git(root, "add", "-A");
    git(root, "commit", "-q", "--allow-empty", "-m", "change");
    return git(root, "rev-parse", "HEAD");
  };
  return { root, commit };
}

describe("scanContent", () => {
  it("finds a secret with its file, line and column, and the line's hash, not the secret", () => {
    const findings = scanContent("src/a.ts", `one\n  ${PLANTED}\n`);
    expect(findings).toEqual([
      {
        path: "src/a.ts",
        line: 2,
        column: 9,
        rule: "generic-assignment",
        kind: "a random-looking value given to a name that says it is a credential",
        lineHash: lineHash(`  ${PLANTED}`),
      },
      expect.objectContaining({ path: "src/a.ts", line: 2, rule: "npm-token" }),
    ]);
    expect(JSON.stringify(findings)).not.toContain(NPM_TOKEN);
  });

  it("hashes the line without its indentation or trailing space, so moving it keeps its entry", () => {
    expect(lineHash(`    ${PLANTED}  `)).toBe(lineHash(PLANTED));
    expect(lineHash(PLANTED)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reads a file with a NUL in it too, since a NUL would be a cheap way to hide a token", () => {
    expect(scanContent("image.png", `\0PNG\n${KEY_HEADER}`).map(({ rule }) => rule)).toEqual([
      "private-key",
    ]);
  });

  it("reads a file with Windows line ends, and hashes each line as with Unix ones", () => {
    const findings = scanContent(
      "win.env",
      `A=1\r\nAPI_TOKEN=${repeatTo("Zq3vK8pT1mX6rB0nW4yH9cL2dF7gJ5sA", 32)}\r\n`,
    );
    expect(findings.map(({ line, rule }) => [line, rule])).toEqual([[2, "generic-assignment"]]);
    expect(findings[0]?.lineHash).toBe(
      lineHash(`API_TOKEN=${repeatTo("Zq3vK8pT1mX6rB0nW4yH9cL2dF7gJ5sA", 32)}`),
    );
  });

  it("reports every credential on a line, in order", () => {
    expect(scanContent("a.txt", `${NPM_TOKEN} ${NPM_TOKEN}`).map(({ column }) => column)).toEqual([
      1,
      NPM_TOKEN.length + 2,
    ]);
  });
});

describe("scanTree", () => {
  it(
    "reads a symbolic link as the link, never the file it points to",
    () => {
      const { root, commit } = repository();
      const outside = mkdtempSync(join(tmpdir(), "secret-scan-outside-"));
      scratch.push(outside);
      writeFileSync(join(outside, "key.pem"), `${KEY_HEADER}\n`);
      symlinkSync(join(outside, "key.pem"), join(root, "link.pem"));
      commit({ "README.md": "hello\n" });
      expect(scanTree(root)).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "reads a UTF-16 file with a byte order mark, of either byte order, as the text it holds",
    () => {
      const { root, commit } = repository();
      const text = `hello\n${KEY_HEADER}\n`;
      const little = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
      const big = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, "utf16le").swap16()]);
      writeFileSync(join(root, "little.txt"), little);
      writeFileSync(join(root, "big.txt"), big);
      commit({});
      expect(scanTree(root).map(({ path, line, column }) => ({ path, line, column }))).toEqual([
        { path: "big.txt", line: 2, column: 1 },
        { path: "little.txt", line: 2, column: 1 },
      ]);
    },
    TIMEOUT,
  );

  it(
    "reads a file that starts with a UTF-16 byte order mark but holds ASCII, of either order, as bytes too",
    () => {
      const { root, commit } = repository();
      writeFileSync(join(root, "little.txt"), markThenAscii(LITTLE_ENDIAN_MARK));
      writeFileSync(join(root, "big.txt"), markThenAscii(BIG_ENDIAN_MARK));
      commit({});
      expect(scanTree(root).map(({ path, line, rule }) => [path, line, rule])).toEqual([
        ["big.txt", 1, "npm-token"],
        ["little.txt", 1, "npm-token"],
      ]);
    },
    TIMEOUT,
  );

  it(
    "reports a line found both as bytes and as UTF-16 once",
    () => {
      const { root, commit } = repository();
      writeFileSync(join(root, "twice.txt"), readTwice());
      commit({});
      expect(scanTree(root).map(({ path, line, rule }) => [path, line, rule])).toEqual([
        ["twice.txt", 2, "private-key"],
      ]);
    },
    TIMEOUT,
  );

  it(
    "reads a big-endian UTF-16 file of an odd number of bytes rather than failing on it",
    () => {
      const { root, commit } = repository();
      const text = Buffer.from(`${KEY_HEADER}\n`, "utf16le").swap16();
      writeFileSync(
        join(root, "odd.txt"),
        Buffer.concat([Buffer.from([0xfe, 0xff]), text, Buffer.from([0])]),
      );
      commit({});
      expect(scanTree(root).map(({ path }) => path)).toEqual(["odd.txt"]);
    },
    TIMEOUT,
  );

  it(
    "refuses a tracked file that is a directory in the working tree, by name",
    () => {
      const { root, commit } = repository();
      commit({ "notes.txt": "hello\n" });
      rmSync(join(root, "notes.txt"));
      mkdirSync(join(root, "notes.txt"));
      expect(() => scanTree(root)).toThrow(/notes\.txt.*directory/);
    },
    TIMEOUT,
  );

  it(
    "refuses a submodule, which it cannot read, by name",
    () => {
      const { root, commit } = repository();
      const head = commit({ "README.md": "hello\n" });
      git(root, "update-index", "--add", "--cacheinfo", `160000,${head},vendor/sub`);
      expect(() => scanTree(root)).toThrow(/vendor\/sub.*submodule/);
    },
    TIMEOUT,
  );
});

describe("the allowlist", () => {
  const entry = (overrides: Partial<AllowlistEntry> = {}): AllowlistEntry => ({
    path: "tests/fake.ts",
    rule: "npm-token",
    reason: "A fake token the tests hand to the publish script's stub",
    lines: [lineHash(NPM_TOKEN)],
    ...overrides,
  });

  it("hides only the listed line, in the listed file, for the listed rule", () => {
    const findings = [
      ...scanContent(
        "tests/fake.ts",
        `${NPM_TOKEN}\n${KEY_HEADER}\nt = "${NPM_TOKEN}"\n${PLANTED}\n`,
      ),
      ...scanContent("src/real.ts", NPM_TOKEN),
    ];
    const { reported, unused } = applyAllowlist(findings, [
      entry({ lines: [lineHash(NPM_TOKEN), lineHash(PLANTED)] }),
    ]);
    expect(reported.map(({ path, line, rule }) => `${path}:${String(line)} ${rule}`)).toEqual([
      "tests/fake.ts:2 private-key",
      "tests/fake.ts:3 npm-token",
      "tests/fake.ts:4 generic-assignment",
      "src/real.ts:1 npm-token",
    ]);
    expect(unused).toEqual([]);
  });

  it("names an entry, or a line of one, that hides nothing, so a stale entry cannot linger", () => {
    const { unused } = applyAllowlist(scanContent("tests/fake.ts", NPM_TOKEN), [
      entry({ lines: [lineHash(NPM_TOKEN), "0".repeat(64)] }),
      entry({ path: "tests/gone.ts" }),
    ]);
    expect(unused).toEqual([
      `tests/fake.ts npm-token ${"0".repeat(64)}`,
      "tests/gone.ts npm-token",
    ]);
  });

  it.each([
    ["no reason", { reason: "" }, /reason/],
    ["a reason too short to say why", { reason: "test" }, /reason/],
    ["an unknown rule", { rule: "nope" }, /rule/],
    ["a line that is not a SHA-256", { lines: ["abc"] }, /SHA-256/],
    ["no line", { lines: [] }, /line/],
    ["an absolute path", { path: "/etc/passwd" }, /path/],
    ["a path that climbs out", { path: "../x.ts" }, /path/],
  ])("refuses an entry with %s", (_name, overrides, message) => {
    expect(() => parseAllowlist(JSON.stringify({ entries: [entry(overrides)] }))).toThrow(message);
  });

  it("refuses two entries for one file and rule, and a field it does not know", () => {
    expect(() => parseAllowlist(JSON.stringify({ entries: [entry(), entry()] }))).toThrow(/twice/);
    expect(() =>
      parseAllowlist(JSON.stringify({ entries: [{ ...entry(), allow: "everything" }] })),
    ).toThrow(/allow/);
  });
});

describe("scanCommits", () => {
  it(
    "finds a secret a commit added, even when a later commit removed it, naming the commit",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      const added = commit({ "src/config.ts": `export const a = 1;\n${PLANTED}\n` });
      commit({ "src/config.ts": "export const a = 1;\n" });
      const head = commit({ "src/other.ts": "export const b = 2;\n" });
      const findings = scanCommits(root, base, head);
      expect(findings.map(({ path, line, rule, commit: at }) => [path, line, rule, at])).toEqual([
        ["src/config.ts", 2, "generic-assignment", added],
        ["src/config.ts", 2, "npm-token", added],
      ]);
      expect(scanTree(root)).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "finds a credential a commit adds to a UTF-16 file, of either order, and only the lines it adds",
    () => {
      const { root, commit } = repository();
      writeFileSync(join(root, "little.txt"), utf16("hello\n", "little"));
      const base = commit({});
      writeFileSync(join(root, "little.txt"), utf16(`hello\n${KEY_HEADER}\n`, "little"));
      writeFileSync(join(root, "big.txt"), utf16(`hi\n${KEY_HEADER}\n`, "big"));
      writeFileSync(join(root, "ascii.txt"), markThenAscii(LITTLE_ENDIAN_MARK));
      const added = commit({});
      expect(
        scanCommits(root, base, added).map(({ path, line, rule, commit: at }) => [
          path,
          line,
          rule,
          at,
        ]),
      ).toEqual([
        ["ascii.txt", 1, "npm-token", added],
        ["big.txt", 2, "private-key", added],
        ["little.txt", 2, "private-key", added],
      ]);
      writeFileSync(join(root, "little.txt"), utf16(`hello\n${KEY_HEADER}\nbye\n`, "little"));
      writeFileSync(join(root, "big.txt"), utf16(`${KEY_HEADER}\nhi\n`, "big"));
      const edited = commit({});
      expect(scanCommits(root, added, edited)).toEqual([]);
      writeFileSync(
        join(root, "little.txt"),
        utf16(`hello\n${KEY_HEADER}\nbye\n${KEY_HEADER}\n`, "little"),
      );
      writeFileSync(join(root, "twice.txt"), readTwice());
      const copied = commit({});
      expect(
        scanCommits(root, edited, copied).map(({ path, line, rule }) => [path, line, rule]),
      ).toEqual([
        ["little.txt", 4, "private-key"],
        ["twice.txt", 2, "private-key"],
      ]);
    },
    TIMEOUT,
  );

  it(
    "reports nothing from before the range, nor a line a commit removed",
    () => {
      const { root, commit } = repository();
      commit({ "key.pem": `${KEY_HEADER}\n` });
      const base = commit({ "README.md": "hello\n" });
      const head = commit({ "key.pem": null });
      expect(scanCommits(root, base, head)).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "finds what a merge commit adds beyond its first parent, and each line once",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      git(root, "checkout", "-q", "-b", "side");
      commit({ "side.txt": "side\n" });
      git(root, "checkout", "-q", "main");
      const onMain = commit({ "main.txt": `${KEY_HEADER}\n` });
      git(root, "merge", "-q", "--no-ff", "--no-commit", "side");
      writeFileSync(join(root, "merged.env"), `${KEY_HEADER}\n`);
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", "merge");
      const head = git(root, "rev-parse", "HEAD");
      // Once each: the line on main by its own commit, and only what the merge itself added by the merge.
      expect(
        scanCommits(root, base, head).map(({ path, rule, commit: at }) => [path, rule, at]),
      ).toEqual([
        ["main.txt", "private-key", onMain],
        ["merged.env", "private-key", head],
      ]);
    },
    TIMEOUT,
  );

  it(
    "reports a line a merged branch added at that branch's commit only, not again at the merge",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      git(root, "checkout", "-q", "-b", "side");
      const onSide = commit({ "side.pem": `${KEY_HEADER}\n` });
      git(root, "checkout", "-q", "main");
      commit({ "main.txt": "main\n" });
      git(root, "merge", "-q", "--no-ff", "--no-commit", "side");
      // What the merge writes beside the branch's line is the merge's own.
      writeFileSync(join(root, "side.pem"), `${KEY_HEADER}\n${KEY_HEADER} merged\n`);
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", "merge");
      const head = git(root, "rev-parse", "HEAD");
      expect(
        scanCommits(root, base, head).map(({ path, line, commit: at }) => [path, line, at]),
      ).toEqual([
        ["side.pem", 1, onSide],
        ["side.pem", 2, head],
      ]);
    },
    TIMEOUT,
  );

  it(
    "reports a second copy of a merged branch's line at the merge, which added it",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      git(root, "checkout", "-q", "-b", "side");
      const onSide = commit({ "side.pem": `${KEY_HEADER}\n` });
      git(root, "checkout", "-q", "main");
      commit({ "main.txt": "main\n" });
      git(root, "merge", "-q", "--no-ff", "--no-commit", "side");
      // The branch held the line once; the merge writes it twice, and the second is the merge's own.
      writeFileSync(join(root, "side.pem"), `${KEY_HEADER}\n${KEY_HEADER}\n`);
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", "merge");
      const head = git(root, "rev-parse", "HEAD");
      expect(
        scanCommits(root, base, head).map(({ path, line, commit: at }) => [path, line, at]),
      ).toEqual([
        ["side.pem", 1, onSide],
        ["side.pem", 2, head],
      ]);
    },
    TIMEOUT,
  );
});

describe("scanCommits, on lines a patch reader could mistake", () => {
  it(
    "finds an added line that starts with ++, which the patch shows as +++",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      const head = commit({ "notes.txt": `++ ${PLANTED}\n` });
      expect(
        scanCommits(root, base, head).map(
          ({ path, line, rule }) => `${path}:${String(line)} ${rule}`,
        ),
      ).toContain("notes.txt:1 npm-token");
    },
    TIMEOUT,
  );

  it(
    "counts the lines of each hunk, so a removed line that starts with -- changes nothing",
    () => {
      const { root, commit } = repository();
      const base = commit({ "notes.txt": "-- one\n++ two\nthree\n" });
      const head = commit({ "notes.txt": `-- one changed\n++ ${PLANTED}\nthree\n-- four\n` });
      expect(
        scanCommits(root, base, head).map(
          ({ path, line, rule }) => `${path}:${String(line)} ${rule}`,
        ),
      ).toEqual(["notes.txt:2 generic-assignment", "notes.txt:2 npm-token"]);
    },
    TIMEOUT,
  );

  it(
    "reads each hunk's header, so a line in a later hunk has its own number",
    () => {
      const { root, commit } = repository();
      const base = commit({ "notes.txt": "-- a\n-- b\nkeep\nkeep too\n" });
      const head = commit({ "notes.txt": `-- a\n-- c\nkeep\nkeep too\n++ ${PLANTED}\n` });
      expect(
        scanCommits(root, base, head).map(
          ({ path, line, rule }) => `${path}:${String(line)} ${rule}`,
        ),
      ).toEqual(["notes.txt:5 generic-assignment", "notes.txt:5 npm-token"]);
    },
    TIMEOUT,
  );

  it(
    "reads a file name as a name, never as a pattern that takes in other files",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      const head = commit({ "key*": "nothing here\n", "key.pem": `${KEY_HEADER}\n` });
      expect(scanCommits(root, base, head).map(({ path }) => path)).toEqual(["key.pem"]);
    },
    TIMEOUT,
  );

  it(
    "names a file whose name holds a quote, a tab, a non-ASCII letter or glob characters as it is",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      const name = 'we"ird\tnäme [+++] *.txt';
      const head = commit({ [name]: `${KEY_HEADER}\n` });
      expect(scanCommits(root, base, head).map(({ path }) => path)).toEqual([name]);
    },
    TIMEOUT,
  );

  it(
    "reads an added file with a NUL in it, and one with Windows line ends",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      const head = commit({
        "blob.bin": `\0\u0001\n${KEY_HEADER}\n`,
        "win.env": `A=1\r\nAPI_TOKEN=${repeatTo("Zq3vK8pT1mX6rB0nW4yH9cL2dF7gJ5sA", 32)}\r\n`,
      });
      expect(
        scanCommits(root, base, head).map(
          ({ path, line, rule }) => `${path}:${String(line)} ${rule}`,
        ),
      ).toEqual(["blob.bin:2 private-key", "win.env:2 generic-assignment"]);
    },
    TIMEOUT,
  );
});

describe("scanCommits, on a branch with a history of its own", () => {
  it(
    "finds what its first commit adds, comparing it with nothing",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      git(root, "checkout", "-q", "--orphan", "unrelated");
      git(root, "rm", "-q", "-r", "--cached", ".");
      rmSync(join(root, "README.md"));
      const head = commit({ "key.pem": `${KEY_HEADER}\n` });
      expect(scanCommits(root, base, head).map(({ path, rule }) => `${path} ${rule}`)).toEqual([
        "key.pem private-key",
      ]);
    },
    TIMEOUT,
  );
});

describe("run.ts, as CI runs it", () => {
  const run = (cwd: string, ...args: string[]) =>
    spawnSync(process.execPath, [RUN, ...args], { cwd, encoding: "utf8" });

  it(
    "fails on a planted credential in the tree, naming where it is and not what it is",
    () => {
      const { root, commit } = repository();
      commit({ "deploy/id_ed25519": `${KEY_HEADER}\nAAAA\n` });
      const result = run(root);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("deploy/id_ed25519:1:1: looks like a secret (a private key)");
      expect(result.stdout).toContain(lineHash(KEY_HEADER));
      expect(result.stdout + result.stderr).not.toContain("AAAA");
    },
    TIMEOUT,
  );

  it(
    "passes a clean tree, and with --commits fails on a secret a pull request's commits added and removed",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      commit({ "a.ts": `${PLANTED}\n` });
      const head = commit({ "a.ts": null });
      expect(run(root).status).toBe(0);
      const result = run(root, "--commits", base, head);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("a.ts:1:");
      expect(result.stdout).not.toContain(NPM_TOKEN);
    },
    TIMEOUT,
  );

  it(
    "takes only full commit ids for --commits, so nothing else reaches git's arguments",
    () => {
      const { root, commit } = repository();
      const base = commit({ "README.md": "hello\n" });
      for (const value of ["main", "--output=/tmp/x", "HEAD~1", base.slice(0, 7)]) {
        const result = run(root, "--commits", value, base);
        expect(result.status, value).toBe(2);
        expect(result.stderr, value).toContain("full commit");
      }
    },
    TIMEOUT,
  );

  it(
    "fails on an allowlist entry that hides nothing",
    () => {
      const { root, commit } = repository();
      commit({
        [ALLOWLIST_PATH]: JSON.stringify({
          entries: [
            {
              path: "gone.ts",
              rule: "npm-token",
              reason: "A fake token that was deleted long ago",
              lines: [lineHash(NPM_TOKEN)],
            },
          ],
        }),
      });
      const result = run(root);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("gone.ts npm-token");
    },
    TIMEOUT,
  );
});

// The repository itself: the scan CI runs passes, and every entry of the allowlist is needed.
describe("this repository", () => {
  it(
    "has no credential in its tree but the deliberate fakes its allowlist names, each with why",
    () => {
      const allowlist = readAllowlist(ROOT);
      const { reported, unused } = applyAllowlist(scanTree(ROOT), allowlist);
      expect(reported).toEqual([]);
      expect(unused).toEqual([]);
      for (const { path } of allowlist) expect(existsSync(join(ROOT, path)), path).toBe(true);
    },
    TIMEOUT,
  );
});
