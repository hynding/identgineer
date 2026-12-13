import { describe, expect, it } from "vitest";
import { parseAllowlist } from "./allowlist.ts";
import { checkTarball, type TarballContents } from "./gate.ts";

const ALLOWLIST = parseAllowlist(
  [
    "limit packed-bytes 100000",
    "limit unpacked-bytes 100000",
    "LICENSE",
    "README.md",
    "dist/index.d.ts",
    "dist/index.js",
    "package.json",
    "",
  ].join("\n"),
  "example.txt",
);

const MANIFEST = {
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
  exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
};

function tarball(change: (contents: TarballContents) => void = () => undefined): TarballContents {
  const contents: TarballContents = {
    packageName: "@identgineer/example",
    manifest: structuredClone(MANIFEST),
    packedBytes: 2000,
    files: [
      { path: "LICENSE", bytes: 10 },
      { path: "README.md", bytes: 10 },
      { path: "dist/index.d.ts", bytes: 10 },
      { path: "dist/index.js", bytes: 10 },
      { path: "package.json", bytes: 10 },
    ],
    texts: new Map([["dist/index.js", "export const answer = 42;\n"]]),
  };
  change(contents);
  return contents;
}

const problems = (contents: TarballContents) =>
  checkTarball(contents, ALLOWLIST, {
    buildRoots: [],
    workspacePackages: ["@identgineer/example"],
  }).map((problem) => problem.message);

describe("checkTarball", () => {
  it("passes a tarball that is what its allowlist says", () => {
    expect(problems(tarball())).toEqual([]);
  });

  it("fails a stray file, naming it", () => {
    const result = problems(tarball((t) => t.files.push({ path: "dist/leftover.js", bytes: 5 })));
    expect(result).toContain(
      "unexpected file in the tarball: dist/leftover.js (not in the allowlist)",
    );
  });

  it("fails a test file in the tarball, on the deny rule as well as on the allowlist", () => {
    const result = problems(tarball((t) => t.files.push({ path: "dist/index.test.js", bytes: 5 })));
    expect(result).toEqual(
      expect.arrayContaining([
        expect.stringContaining("dist/index.test.js is a test file"),
        "unexpected file in the tarball: dist/index.test.js (not in the allowlist)",
      ]),
    );
  });

  it("fails a source map whose sources are absolute paths", () => {
    const result = problems(
      tarball((t) => {
        t.files.push({ path: "dist/index.js.map", bytes: 60 });
        t.texts.set("dist/index.js.map", '{"version":3,"sources":["/home/ci/work/src/index.ts"]}');
      }),
    );
    expect(result).toEqual(
      expect.arrayContaining([
        expect.stringContaining("dist/index.js.map is a source map"),
        expect.stringContaining(
          "dist/index.js.map:1: an absolute path of the build machine: /home/ci/",
        ),
      ]),
    );
  });

  it("fails a packed README with a relative link that leaves the package", () => {
    const result = problems(
      tarball((t) => t.texts.set("README.md", "See [the tokens](../tokens/README.md).")),
    );
    expect(result).toEqual([
      "README.md links to ../tokens/README.md, which is outside the package: link the repository's url instead",
    ]);
  });

  it("fails a secret-looking string in a packed file", () => {
    const result = problems(
      tarball((t) =>
        t.texts.set("dist/index.js", `export const key = "${"ghp_" + "x".repeat(36)}";`),
      ),
    );
    expect(result).toEqual([expect.stringContaining("dist/index.js:1: looks like a secret")]);
  });

  it("fails a postinstall script", () => {
    const result = problems(
      tarball((t) => {
        t.manifest = { ...t.manifest, scripts: { postinstall: "node setup.js" } };
      }),
    );
    expect(result).toEqual([expect.stringContaining("has a postinstall script")]);
  });

  it("fails an exports entry whose file the tarball lacks", () => {
    const result = problems(
      tarball((t) => {
        t.manifest = {
          ...t.manifest,
          exports: { ...t.manifest.exports, "./missing": "./dist/missing.js" },
        };
      }),
    );
    expect(result).toEqual([
      'exports["./missing"] points at ./dist/missing.js, which is not in the tarball',
    ]);
  });

  it("fails a tarball over its size limit", () => {
    expect(problems(tarball((t) => (t.packedBytes = 100001)))).toEqual([
      "the tarball is 100001 bytes, more than the 100000 its allowlist allows",
    ]);
  });

  it("imports found in the packed javascript must be declared", () => {
    const result = problems(tarball((t) => t.texts.set("dist/index.js", 'import "left-pad";\n')));
    expect(result).toEqual([
      'dist/index.js imports "left-pad", which is not in dependencies or peerDependencies',
    ]);
  });
});
