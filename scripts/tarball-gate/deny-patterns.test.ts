import { describe, expect, it } from "vitest";
import { findDeniedFiles } from "./deny-patterns.ts";

const denied = (paths: string[]) => findDeniedFiles(paths).map((problem) => problem.message);

describe("findDeniedFiles", () => {
  it("accepts built output, declarations, css, json and the usual top-level files", () => {
    expect(
      denied([
        "package.json",
        "README.md",
        "LICENSE",
        "dist/index.js",
        "dist/index.d.ts",
        "dist/a.css",
        "dist/data.json",
        "loader/index.js",
      ]),
    ).toEqual([]);
  });

  it.each([
    ["dist/a.test.js", "a test file"],
    ["dist/a.spec.js", "a test file"],
    ["dist/a.test.d.ts", "a test file"],
    ["dist/__fixtures__/a.json", "a fixtures folder"],
    ["dist/__golden__/a.css", "a golden-files folder"],
    ["browser/without-calc-size.ts", "a browser test helper folder"],
    ["dist/browser/x.js", "a browser test helper folder"],
    [".env", "a dotfile"],
    ["dist/.cache/a.js", "a dotfile"],
    [".npmrc", "a dotfile"],
    ["dist/index.js.map", "a source map"],
    ["pnpm-lock.yaml", "a lockfile"],
    ["package-lock.json", "a lockfile"],
    ["src/index.ts", "TypeScript source"],
    ["stencil-bundles.ts", "TypeScript source"],
    ["tsconfig.build.json", "a tsconfig"],
    ["node_modules/x/index.js", "a node_modules folder"],
    ["scripts/build.ts", "TypeScript source"],
  ])("rejects %s as %s", (path, kind) => {
    expect(denied([path])).toEqual(
      expect.arrayContaining([expect.stringContaining(`${path} is ${kind}`)]),
    );
  });
});
