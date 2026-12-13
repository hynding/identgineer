import { describe, expect, it } from "vitest";
import { checkManifest, type PackedManifest } from "./manifest-check.ts";

const FILES = [
  "package.json",
  "LICENSE",
  "README.md",
  "dist/index.js",
  "dist/index.d.ts",
  "dist/a.css",
  "dist/themes/dark.css",
];

const GOOD: PackedManifest = {
  name: "@identgineer/example",
  version: "0.0.0",
  description: "An example.",
  license: "MIT",
  repository: { type: "git", url: "git+https://example.invalid/x.git" },
  type: "module",
  sideEffects: false,
  engines: { node: ">=22.13" },
  files: ["dist"],
  main: "./dist/index.js",
  types: "./dist/index.d.ts",
  exports: {
    ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
    "./a.css": "./dist/a.css",
    "./themes/*.css": "./dist/themes/*.css",
  },
  dependencies: { "@identgineer/tokens": "^0.0.0" },
};

const check = (
  manifest: Record<string, unknown>,
  files: string[] = FILES,
  imports: Record<string, string[]> = {},
) =>
  checkManifest({ ...GOOD, ...manifest }, files, {
    importedFrom: new Map(Object.entries(imports)),
    workspacePackages: ["@identgineer/example", "@identgineer/tokens"],
  }).map((problem) => problem.message);

describe("checkManifest", () => {
  it("accepts a manifest whose entries are built files that the tarball holds", () => {
    expect(check({})).toEqual([]);
  });

  it.each([
    "preinstall",
    "install",
    "postinstall",
    "prepare",
    "prepack",
    "postpack",
    "prepublishOnly",
  ])("rejects a %s script, which would run for whoever installs the package", (name) => {
    expect(check({ scripts: { [name]: "node x.js", build: "tsc" } })).toEqual([
      `the manifest has a ${name} script ("node x.js"): a published package must not run code when it is installed or packed`,
    ]);
  });

  it("accepts the scripts that only this repository runs", () => {
    expect(check({ scripts: { build: "tsc", typecheck: "tsc -p ." } })).toEqual([]);
  });

  it("rejects an export whose file the tarball does not hold", () => {
    expect(
      check({
        exports: {
          ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
          "./x": "./dist/x.js",
        },
      }),
    ).toEqual(['exports["./x"] points at ./dist/x.js, which is not in the tarball']);
  });

  it("rejects an export wildcard that matches no file", () => {
    expect(
      check({
        exports: {
          ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
          "./z/*.css": "./dist/z/*.css",
        },
      }),
    ).toEqual([
      'exports["./z/*.css"] points at ./dist/z/*.css, which matches no file in the tarball',
    ]);
  });

  it("rejects an export of TypeScript source, and one that leaves the package", () => {
    expect(
      check(
        {
          exports: {
            ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
            "./s": "./src/s.ts",
            "./up": "../x.js",
          },
        },
        [...FILES, "src/s.ts"],
      ),
    ).toEqual([
      'exports["./s"] points at ./src/s.ts, which is TypeScript source: published entries are built files',
      'exports["./up"] points at ../x.js, which is not a path inside the package ("./...")',
    ]);
  });

  it("requires the types condition to come first", () => {
    expect(
      check({ exports: { ".": { default: "./dist/index.js", types: "./dist/index.d.ts" } } }),
    ).toEqual([
      'exports["."] lists "types" after "default": "types" must come first or a compiler never reads it',
    ]);
  });

  it("requires an exports map", () => {
    expect(check({ exports: undefined })).toContain("the manifest has no exports map");
  });

  it("rejects main, module and types that disagree with the root export", () => {
    expect(check({ main: "./dist/other.js" }, [...FILES, "dist/other.js"])).toEqual([
      'main is ./dist/other.js but exports["."] resolves to ./dist/index.js',
    ]);
    expect(check({ types: "./dist/other.d.ts" }, [...FILES, "dist/other.d.ts"])).toEqual([
      'types is ./dist/other.d.ts but exports["."] has ./dist/index.d.ts',
    ]);
  });

  it("requires the fields a published package carries", () => {
    for (const field of [
      "description",
      "license",
      "repository",
      "engines",
      "files",
      "sideEffects",
    ]) {
      expect(check({ [field]: undefined })).toEqual([`the manifest has no ${field}`]);
    }
  });

  it("requires a LICENSE file when the manifest names a licence", () => {
    expect(
      check(
        {},
        FILES.filter((path) => path !== "LICENSE"),
      ),
    ).toEqual(["the manifest names the licence MIT but the tarball holds no LICENSE file"]);
  });

  it("rejects a dependency range that is still a workspace or file reference", () => {
    expect(check({ dependencies: { "@identgineer/tokens": "workspace:*" } })).toEqual([
      'dependencies["@identgineer/tokens"] is "workspace:*": pack must turn it into a version range',
    ]);
    expect(check({ dependencies: { a: "file:../a" } })).toEqual([
      'dependencies["a"] is "file:../a": pack must turn it into a version range',
    ]);
  });

  it("rejects a dependency on a package of this repository that is not one of the packed ones", () => {
    expect(check({ dependencies: { "@identgineer/site": "^0.0.0" } })).toEqual([
      'dependencies["@identgineer/site"] is not a package this repository ships',
    ]);
  });

  it("rejects a bare import that the manifest does not declare as a dependency or peer", () => {
    expect(
      check({}, FILES, {
        "dist/index.js": [
          "@identgineer/tokens",
          "@stencil/core/internal/client",
          "node:fs",
          "@identgineer/example/x",
        ],
      }),
    ).toEqual([
      'dist/index.js imports "@stencil/core", which is not in dependencies or peerDependencies',
    ]);
  });

  it("does not take a devDependency for a declared one", () => {
    expect(
      check({ devDependencies: { zod: "^3.0.0" } }, FILES, { "dist/index.js": ["zod"] }),
    ).toEqual(['dist/index.js imports "zod", which is not in dependencies or peerDependencies']);
  });

  it("accepts an import of a peer dependency", () => {
    expect(
      check({ peerDependencies: { react: "^19" } }, FILES, {
        "dist/index.js": ["react/jsx-runtime"],
      }),
    ).toEqual([]);
  });
});
