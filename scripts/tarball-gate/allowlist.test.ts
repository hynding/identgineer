import { describe, expect, it } from "vitest";
import {
  compareWithAllowlist,
  formatAllowlist,
  limitWithMargin,
  newAllowlist,
  parseAllowlist,
  updateAllowlist,
} from "./allowlist.ts";

const TEXT = [
  "# @identgineer/example: the files its tarball may hold.",
  "limit packed-bytes 5000",
  "limit unpacked-bytes 20000",
  "pattern dist/chunks/p-*.js 2 3 4000",
  "LICENSE",
  "README.md",
  "dist/index.d.ts",
  "dist/index.js",
  "package.json",
  "",
].join("\n");

const file = (path: string, bytes = 100) => ({ path, bytes });
const BASE = [
  file("LICENSE"),
  file("README.md"),
  file("dist/index.d.ts"),
  file("dist/index.js"),
  file("package.json"),
  file("dist/chunks/p-a1.js", 1000),
  file("dist/chunks/p-b2.js", 1000),
];

describe("parseAllowlist", () => {
  it("reads the limits, the patterns and the exact files, and skips comments", () => {
    expect(parseAllowlist(TEXT, "example.txt")).toEqual({
      limits: { packedBytes: 5000, unpackedBytes: 20000 },
      patterns: [{ glob: "dist/chunks/p-*.js", minCount: 2, maxCount: 3, maxBytes: 4000 }],
      files: ["LICENSE", "README.md", "dist/index.d.ts", "dist/index.js", "package.json"],
    });
  });

  it("names the file and line of a listing that is not sorted", () => {
    const text = TEXT.replace("LICENSE\nREADME.md", "README.md\nLICENSE");
    expect(() => parseAllowlist(text, "example.txt")).toThrow(/example\.txt:\d+.*sorted/);
  });

  it("rejects a file listed twice", () => {
    expect(() => parseAllowlist(TEXT.replace("LICENSE\n", "LICENSE\nLICENSE\n"), "e.txt")).toThrow(
      /e\.txt:\d+.*twice/,
    );
  });

  it("rejects a line it does not understand, and a missing limit", () => {
    expect(() => parseAllowlist("limit nonsense 3\n", "e.txt")).toThrow(/e\.txt:1/);
    expect(() => parseAllowlist("README.md\n", "e.txt")).toThrow(/packed-bytes/);
  });

  it("formats what it parsed back to the same text", () => {
    expect(
      formatAllowlist(
        parseAllowlist(TEXT, "e.txt"),
        "# @identgineer/example: the files its tarball may hold.",
      ),
    ).toBe(TEXT);
  });
});

describe("compareWithAllowlist", () => {
  const allowlist = parseAllowlist(TEXT, "example.txt");
  const compare = (files: typeof BASE, packedBytes = 3000) =>
    compareWithAllowlist(files, packedBytes, allowlist).map((problem) => problem.message);

  it("passes the files it lists, with the hashed chunks inside their bounds", () => {
    expect(compare(BASE)).toEqual([]);
  });

  it("fails a file the list does not hold, naming it", () => {
    expect(compare([...BASE, file("dist/stray.js")])).toEqual([
      "unexpected file in the tarball: dist/stray.js (not in the allowlist)",
    ]);
  });

  it("fails a file the list holds and the tarball lacks, naming it", () => {
    expect(compare(BASE.filter((entry) => entry.path !== "README.md"))).toEqual([
      "file missing from the tarball: README.md (listed in the allowlist)",
    ]);
  });

  it("fails too few or too many files for a pattern, and too many bytes", () => {
    expect(compare(BASE.filter((entry) => entry.path !== "dist/chunks/p-b2.js"))).toEqual([
      "1 file matches dist/chunks/p-*.js, fewer than the 2 the allowlist expects",
    ]);
    const many = [...BASE, file("dist/chunks/p-c3.js", 10), file("dist/chunks/p-d4.js", 10)];
    expect(compare(many)).toEqual([
      "4 files match dist/chunks/p-*.js, more than the 3 the allowlist allows",
    ]);
    const heavy = BASE.map((entry) =>
      entry.path === "dist/chunks/p-a1.js" ? file(entry.path, 4000) : entry,
    );
    expect(compare(heavy)).toEqual([
      "the files matching dist/chunks/p-*.js are 5000 bytes, more than the 4000 the allowlist allows",
    ]);
  });

  it("lets {hash} and {hex} stand for a build hash, and nothing longer or shorter", () => {
    const hashed = parseAllowlist(
      [
        "limit packed-bytes 5000",
        "limit unpacked-bytes 20000",
        "pattern dist/esm/*-{hash}.js 1 2 1000",
        "pattern dist/lazy/p-{hex}.entry.js 1 2 1000",
        "dist/esm/idg-button_2.entry.js",
        "",
      ].join("\n"),
      "hashed.txt",
    );
    const check = (paths: string[]) =>
      compareWithAllowlist(
        paths.map((path) => file(path)),
        10,
        hashed,
      ).map((problem) => problem.message);
    expect(
      check([
        "dist/esm/aria-_-liCYnU.js",
        "dist/lazy/p-04a1b2c3.entry.js",
        "dist/esm/idg-button_2.entry.js",
      ]),
    ).toEqual([]);
    expect(
      check(["dist/esm/aria-_-liCYnU.js", "dist/lazy/p-04a1b2c3.entry.js", "dist/esm/x.entry.js"]),
    ).toEqual([
      "unexpected file in the tarball: dist/esm/x.entry.js (not in the allowlist)",
      "file missing from the tarball: dist/esm/idg-button_2.entry.js (listed in the allowlist)",
    ]);
    expect(
      check([
        "dist/esm/aria-short.js",
        "dist/lazy/p-04a1b2c3.entry.js",
        "dist/esm/idg-button_2.entry.js",
      ]),
    ).toEqual([
      "unexpected file in the tarball: dist/esm/aria-short.js (not in the allowlist)",
      "0 files match dist/esm/*-{hash}.js, fewer than the 1 the allowlist expects",
    ]);
  });

  it("does not let a pattern match a path in a deeper folder", () => {
    expect(compare([...BASE, file("dist/chunks/deep/p-z.js")])).toEqual([
      "unexpected file in the tarball: dist/chunks/deep/p-z.js (not in the allowlist)",
    ]);
  });

  it("fails a tarball over the packed size limit, and files over the unpacked one", () => {
    expect(compare(BASE, 5001)).toEqual([
      "the tarball is 5001 bytes, more than the 5000 its allowlist allows",
    ]);
    const big = BASE.map((entry) =>
      entry.path === "dist/index.js" ? file(entry.path, 30000) : entry,
    );
    expect(compare(big)).toEqual([
      "the files are 32400 bytes unpacked, more than the 20000 their allowlist allows",
    ]);
  });
});

describe("updateAllowlist", () => {
  it("lists the files that no pattern covers, sorted, and keeps the limits and patterns", () => {
    const shuffled = [...BASE].reverse().concat({ path: "dist/new.js", bytes: 5 });
    const updated = updateAllowlist(parseAllowlist(TEXT, "e.txt"), shuffled);
    expect(updated.files).toEqual([
      "LICENSE",
      "README.md",
      "dist/index.d.ts",
      "dist/index.js",
      "dist/new.js",
      "package.json",
    ]);
    expect(updated.limits).toEqual({ packedBytes: 5000, unpackedBytes: 20000 });
    expect(updated.patterns).toHaveLength(1);
  });
});

describe("limitWithMargin", () => {
  it("is a quarter more than the size, rounded up to a thousand bytes", () => {
    expect(limitWithMargin(18_678)).toBe(24_000);
    expect(limitWithMargin(83_226)).toBe(105_000);
    expect(limitWithMargin(1_000)).toBe(2_000);
    expect(limitWithMargin(800)).toBe(1_000);
  });

  it("never allows less than the size", () => {
    for (const bytes of [1, 799, 800, 801, 1_000, 99_999, 123_456]) {
      expect(limitWithMargin(bytes)).toBeGreaterThan(bytes);
    }
  });
});

describe("newAllowlist", () => {
  it("sets the limits of a package that has none from what its tarball holds now, with the margin", () => {
    expect(
      newAllowlist(21_577, [
        { path: "a", bytes: 90_000 },
        { path: "b", bytes: 4_510 },
      ]),
    ).toEqual({
      limits: { packedBytes: 27_000, unpackedBytes: 119_000 },
      patterns: [],
      files: [],
    });
  });
});
