import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PATH = join(ROOT, ".github/CODEOWNERS");
const TEXT = existsSync(PATH) ? readFileSync(PATH, "utf8") : "";
const OWNER = "@hynding";

/** Each rule as its pattern and owners; comments and blank lines left out. */
const rules = TEXT.split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "" && !line.startsWith("#"))
  .map((line) => {
    const [pattern = "", ...owners] = line.split(/\s+/);
    return { pattern, owners };
  });

// What a pull request could change to let itself through: the secret scan's allowlist, the rules
// every workflow is held to, the workflows themselves and the release. A code owner reviews each;
// a ruleset that requires their review (SECURITY.md) makes that binding.
const GUARDED = [
  "/.github/",
  "/scripts/secret-scan/",
  "/tests/workflow-rules.ts",
  "/tests/workflow-rules.test.ts",
  "/scripts/release/",
];

describe(".github/CODEOWNERS", () => {
  it("exists", () => {
    expect(TEXT).not.toBe("");
  });

  it("gives each guarded path to the maintainer", () => {
    for (const path of GUARDED) {
      expect(rules.find((rule) => rule.pattern === path)?.owners, path).toEqual([OWNER]);
    }
  });

  it("names only paths that exist, each rooted at the repository", () => {
    for (const { pattern } of rules) {
      expect(pattern, pattern).toMatch(/^\//);
      expect(existsSync(join(ROOT, pattern)), pattern).toBe(true);
    }
  });

  // A later rule wins in CODEOWNERS, so any rule giving a guarded path to another owner would do.
  it("gives every rule to the maintainer alone, so no later rule hands a guarded path on", () => {
    for (const { pattern, owners } of rules) expect(owners, pattern).toEqual([OWNER]);
  });
});
