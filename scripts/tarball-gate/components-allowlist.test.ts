import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareWithAllowlist, parseAllowlist } from "./allowlist.ts";
import { allowlistPath } from "./packages.ts";
import type { PackedFile } from "./problem.ts";

const allowlist = parseAllowlist(
  readFileSync(allowlistPath("components"), "utf8"),
  "components.txt",
);

/** Digits and letters make eight distinct characters that stand for a hash in a name. */
function hashed(glob: string, index: number): string {
  const hash = `h${String(index).padStart(7, "0")}`;
  return glob.replace("{hash}", hash).replace("{hex}", hash.replace("h", "a"));
}

/** The tarball the committed allowlist describes: its files, and as many of each pattern as it expects. */
function expectedTarball(): PackedFile[] {
  const files: PackedFile[] = allowlist.files.map((path) => ({ path, bytes: 10 }));
  for (const pattern of allowlist.patterns) {
    for (let index = 0; index < pattern.minCount; index += 1) {
      files.push({ path: hashed(pattern.glob, index), bytes: 10 });
    }
  }
  return files;
}

function problemsOf(files: readonly PackedFile[]): string[] {
  return compareWithAllowlist(files, 1, allowlist).map((problem) => problem.message);
}

describe("the components allowlist", () => {
  it("holds the tarball it describes", () => {
    expect(problemsOf(expectedTarball())).toEqual([]);
  });

  it("fails a stray chunk whose name looks like a hashed one", () => {
    const files = [...expectedTarball(), { path: "dist/esm/evil-abcdefgh.js", bytes: 10 }];
    expect(problemsOf(files)).toEqual([
      "unexpected file in the tarball: dist/esm/evil-abcdefgh.js (not in the allowlist)",
    ]);
  });

  it("fails a stray lazy-bundle chunk, because the count of p-{hash}.js files is exact", () => {
    const files = [...expectedTarball(), { path: "dist/identgineer/p-evil1234.js", bytes: 10 }];
    expect(problemsOf(files)).toEqual([
      expect.stringMatching(/^33 files match dist\/identgineer\/p-\{hash\}\.js, more than the 32/),
    ]);
  });

  it("fails a shared chunk that is gone", () => {
    const files = expectedTarball().filter((file) => !file.path.startsWith("dist/esm/focus-"));
    expect(problemsOf(files)).toEqual([
      expect.stringMatching(/^0 files match dist\/esm\/focus-\{hash\}\.js, fewer than the 1/),
    ]);
  });
});
