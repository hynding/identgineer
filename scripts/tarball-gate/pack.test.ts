import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseAllowlist } from "./allowlist.ts";
import { checkTarball } from "./gate.ts";
import { packPackage } from "./pack.ts";

// These run the real `pnpm pack` on a small package, so they show the gate catches what a real
// tarball holds, not only what its pure rules are told.
const ALLOWLIST = parseAllowlist(
  [
    "limit packed-bytes 20000",
    "limit unpacked-bytes 20000",
    "LICENSE",
    "README.md",
    "dist/index.d.ts",
    "dist/index.js",
    "package.json",
    "",
  ].join("\n"),
  "fixture.txt",
);

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function writeFixture(
  manifestChanges: Record<string, unknown>,
  extraFiles: Record<string, string>,
) {
  const root = mkdtempSync(join(tmpdir(), "gate-fixture-"));
  directories.push(root);
  const packageDirectory = join(root, "package");
  mkdirSync(join(packageDirectory, "dist"), { recursive: true });
  const manifest = {
    name: "@identgineer/fixture",
    version: "0.0.0",
    private: true,
    description: "A fixture.",
    license: "MIT",
    repository: { type: "git", url: "git+https://example.invalid/fixture.git" },
    type: "module",
    sideEffects: false,
    engines: { node: ">=22.13" },
    files: ["dist"],
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
    ...manifestChanges,
  };
  const files: Record<string, string> = {
    "package.json": JSON.stringify(manifest),
    LICENSE: "MIT\n",
    "README.md": "# fixture\n",
    "dist/index.js": "export const answer = 42;\n",
    "dist/index.d.ts": "export declare const answer = 42;\n",
    ...extraFiles,
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(packageDirectory, path, ".."), { recursive: true });
    writeFileSync(join(packageDirectory, path), content);
  }
  return { root, packageDirectory };
}

function problemsOf(manifestChanges: Record<string, unknown>, extraFiles: Record<string, string>) {
  const { root, packageDirectory } = writeFixture(manifestChanges, extraFiles);
  const { contents } = packPackage(packageDirectory, "@identgineer/fixture", join(root, "work"));
  return checkTarball(contents, ALLOWLIST, {
    buildRoots: [root],
    workspacePackages: ["@identgineer/fixture"],
  }).map((problem) => problem.message);
}

describe("the gate on a real tarball", () => {
  it("passes a package that holds exactly what its allowlist lists", { timeout: 30_000 }, () => {
    expect(problemsOf({}, {})).toEqual([]);
  });

  it("fails a stray file that a `files` entry reaches", { timeout: 30_000 }, () => {
    const problems = problemsOf(
      { files: ["dist", "notes"] },
      { "notes/todo.txt": "remember to remove this\n" },
    );
    expect(problems).toEqual([
      "unexpected file in the tarball: notes/todo.txt (not in the allowlist)",
    ]);
  });

  it("fails a test file and a source map with an absolute path", { timeout: 30_000 }, () => {
    const problems = problemsOf(
      {},
      {
        "dist/index.test.js": "export {};\n",
        "dist/index.js.map": '{"version":3,"sources":["/home/ci/work/src/index.ts"]}',
      },
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("dist/index.test.js is a test file"),
        expect.stringContaining("dist/index.js.map is a source map"),
        expect.stringContaining("an absolute path of the build machine: /home/ci/"),
      ]),
    );
  });

  it("fails an install script, and an export whose file is not packed", { timeout: 30_000 }, () => {
    const problems = problemsOf(
      {
        scripts: { postinstall: "node dist/index.js" },
        exports: { ".": "./dist/index.js", "./gone": "./dist/gone.js" },
      },
      {},
    );
    expect(problems).toEqual([
      expect.stringContaining("has a postinstall script"),
      'exports["./gone"] points at ./dist/gone.js, which is not in the tarball',
    ]);
  });
});
