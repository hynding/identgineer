import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLockfile } from "./lockfile.ts";

const SAMPLE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

importers:

  .:
    devDependencies:
      '@scope/tool':
        specifier: 1.0.0
        version: 1.0.0(peer@2.0.0)

  packages/a:
    dependencies:
      b:
        specifier: workspace:^
        version: link:../b

packages:

  '@scope/tool@1.0.0':
    resolution: {integrity: sha512-AAAA, tarball: 'https://example.invalid/t.tgz'}
    engines: {node: '>=16.0.0', npm: "it's"}
    cpu: [x64, arm64]

snapshots:

  '@scope/tool@1.0.0(peer@2.0.0)':
    dependencies:
      peer: 2.0.0
    transitivePeerDependencies:
      - supports-color
      - '@types/node'
`;

describe("reading pnpm-lock.yaml", () => {
  it("reads block mappings, quoted and plain keys, flow mappings and sequences, and block sequences", () => {
    expect(parseLockfile(SAMPLE)).toEqual({
      lockfileVersion: "9.0",
      settings: { autoInstallPeers: "true" },
      importers: {
        ".": {
          devDependencies: {
            "@scope/tool": { specifier: "1.0.0", version: "1.0.0(peer@2.0.0)" },
          },
        },
        "packages/a": {
          dependencies: { b: { specifier: "workspace:^", version: "link:../b" } },
        },
      },
      packages: {
        "@scope/tool@1.0.0": {
          resolution: { integrity: "sha512-AAAA", tarball: "https://example.invalid/t.tgz" },
          engines: { node: ">=16.0.0", npm: "it's" },
          cpu: ["x64", "arm64"],
        },
      },
      snapshots: {
        "@scope/tool@1.0.0(peer@2.0.0)": {
          dependencies: { peer: "2.0.0" },
          transitivePeerDependencies: ["supports-color", "@types/node"],
        },
      },
    });
  });

  it("reads a single-quoted scalar with an escaped quote", () => {
    expect(parseLockfile("key: 'it''s'\n")).toEqual({ key: "it's" });
  });

  it("skips comment lines, as pnpm-workspace.yaml holds them", () => {
    expect(parseLockfile('# why\npackages:\n  # which\n  - "packages/*"\n\n# end\n')).toEqual({
      packages: ["packages/*"],
    });
  });

  it.each([
    ["a comment after a plain value", "a: b #c\n", 1],
    ["a comment after a sequence item", "packages:\n  - packages/* # why\n", 2],
    ["a comment after a key", "packages: # why\n  - packages/*\n", 1],
  ])("refuses %s rather than reading it into the value", (_name, text, line) => {
    expect(() => parseLockfile(text)).toThrow(
      `pnpm-lock.yaml line ${String(line)}: a comment after a value`,
    );
  });

  it("reads a # inside a plain value as part of it, as YAML does", () => {
    expect(parseLockfile("a: b#c\n")).toEqual({ a: "b#c" });
  });

  it("names the file it was given in what it refuses", () => {
    expect(() => parseLockfile("just text\n", "pnpm-workspace.yaml")).toThrow(
      "pnpm-workspace.yaml line 1: a line that is not a key",
    );
  });

  it.each([
    ["a tab for indentation", "a:\n\tb: c\n"],
    ["a block scalar", "a: |\n  text\n"],
    ["an anchor", "a: &x b\n"],
    ["an alias", "a: *x\n"],
    ["a key repeated", "a: 1\na: 2\n"],
    ["an indentation it did not open", "a: 1\n    b: 2\n"],
    ["a line that is not a key", "just text\n"],
    ["the lockfile version it was not written for", "lockfileVersion: '6.0'\n"],
  ])("refuses %s, with the line, instead of guessing", (_, text) => {
    expect(() => parseLockfile(text)).toThrow(/line \d+|lockfile version/);
  });

  it("reads the repository's own lockfile", () => {
    const lockfile = parseLockfile(
      readFileSync(new URL("../../pnpm-lock.yaml", import.meta.url), "utf8"),
    );
    expect(lockfile.lockfileVersion).toBe("9.0");
    expect(Object.keys(lockfile.importers ?? {})).toContain("packages/components");
  });
});
