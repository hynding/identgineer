import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { describePeak, lintGroups, peakWarning, ROOT_GROUP, type LintGroup } from "./groups.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

describe("the lint's groups", () => {
  it("gives each folder with a tsconfig.json a group of its own, and the root the rest", () => {
    expect(
      lintGroups(["tsconfig.json", "packages/b/tsconfig.json", "apps/a/tsconfig.json"]),
    ).toEqual([
      { name: "apps/a", patterns: ["apps/a"], ignorePatterns: [] },
      { name: "packages/b", patterns: ["packages/b"], ignorePatterns: [] },
      { name: ROOT_GROUP, patterns: ["."], ignorePatterns: ["apps/a/", "packages/b/"] },
    ]);
  });

  it("keeps a folder inside another's group out of the outer group", () => {
    expect(lintGroups(["a/tsconfig.json", "a/b/tsconfig.json"])).toEqual([
      { name: "a", patterns: ["a"], ignorePatterns: ["a/b/"] },
      { name: "a/b", patterns: ["a/b"], ignorePatterns: [] },
      { name: ROOT_GROUP, patterns: ["."], ignorePatterns: ["a/"] },
    ]);
  });

  it("reads only files named tsconfig.json, which is what the project service opens", () => {
    expect(lintGroups(["a/tsconfig.build.json", "b/tsconfig.json.bak", "tsconfig.json"])).toEqual([
      { name: ROOT_GROUP, patterns: ["."], ignorePatterns: [] },
    ]);
  });

  it("lints every file the whole configuration lints in exactly one group, and no other file", async () => {
    const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(listed.status).toBe(0);
    const files = listed.stdout.split("\n").filter((file) => file !== "");
    const groups = lintGroups(files);
    expect(groups.length).toBeGreaterThan(10);
    const whole = new ESLint({ cwd: ROOT });
    const byGroup = groups.map((group) => ({
      group,
      eslint: new ESLint({ cwd: ROOT, ignorePatterns: [...group.ignorePatterns] }),
    }));
    const within = (group: LintGroup, file: string): boolean =>
      group.patterns.some((pattern) => pattern === "." || file.startsWith(`${pattern}/`));
    const wrong: string[] = [];
    let linted = 0;
    for (const file of files) {
      const expected = !(await whole.isPathIgnored(file));
      if (expected) linted += 1;
      const owners: string[] = [];
      for (const { group, eslint } of byGroup) {
        if (within(group, file) && !(await eslint.isPathIgnored(file))) owners.push(group.name);
      }
      if (owners.length !== (expected ? 1 : 0)) wrong.push(`${file}: ${owners.join(", ")}`);
    }
    expect(wrong).toEqual([]);
    expect(linted).toBeGreaterThan(1000);
  }, 120_000);
});

describe("the lint's peak memory", () => {
  it("says a group's files, peak and time", () => {
    expect(describePeak({ group: "apps/site", files: 431, peakMiB: 2194.4, seconds: 39.12 })).toBe(
      "lint apps/site: 431 files, peak 2194 MiB, 39.1 s",
    );
  });

  it("warns of a peak past the mark, and only then", () => {
    const peak = { group: "packages/components", files: 509, peakMiB: 3100, seconds: 45 };
    expect(peakWarning(peak, 3072)).toBe(
      "lint packages/components peaked at 3100 MiB, past the 3072 MiB mark: Node's default heap is about 4 GiB",
    );
    expect(peakWarning({ ...peak, peakMiB: 3072 }, 3072)).toBeUndefined();
  });
});
