import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkEntryPoints } from "./entry-points.ts";
import type { PackedTarball } from "./pack.ts";

const compiler = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const happyDom = createRequire(
  join(import.meta.dirname, "../../packages/variations/package.json"),
).resolve("happy-dom");

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), "entry-points-test-"));
  directories.push(directory);
  return directory;
}

function elementPackage(definesTag: boolean): PackedTarball {
  const root = join(temporary(), "package");
  const files: Record<string, string> = {
    "dist/components/idg-fake.js": [
      "export class IdgFake {}",
      definesTag
        ? "export function defineCustomElement() { customElements.define('idg-fake', class extends HTMLElement {}); }"
        : "export function defineCustomElement() {}",
    ].join("\n"),
    "dist/components/idg-fake.d.ts":
      "export declare class IdgFake {}\nexport declare function defineCustomElement(): void;\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const manifest = {
    name: "@identgineer/fake",
    version: "0.0.0",
    exports: {
      "./custom-elements/idg-*": {
        types: "./dist/components/idg-*.d.ts",
        default: "./dist/components/idg-*.js",
      },
    },
  };
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
  return {
    unpackedDirectory: root,
    contents: {
      packageName: "@identgineer/fake",
      manifest,
      packedBytes: 0,
      files: Object.keys(files).map((path) => ({ path, bytes: 1 })),
      texts: new Map(),
    },
  };
}

function options(extra: object = {}) {
  return {
    resolveOnly: ["@identgineer/fake"],
    workspacePackages: ["@identgineer/fake"],
    installedDependency: () => undefined,
    ...extra,
  };
}

const DEFINE = [
  { specifier: "@identgineer/fake/custom-elements/idg-fake", tag: "idg-fake", domModule: happyDom },
];

describe("checkEntryPoints", () => {
  it("expands a wildcard entry, resolving and typing it, and registers the element it defines", () => {
    const consumer = join(temporary(), "consumer");
    expect(
      checkEntryPoints([elementPackage(true)], consumer, compiler, options({ define: DEFINE })),
    ).toEqual([]);
  });

  it("fails when defining the element registers no custom element of that tag", () => {
    const consumer = join(temporary(), "consumer");
    const problems = checkEntryPoints(
      [elementPackage(false)],
      consumer,
      compiler,
      options({ define: DEFINE }),
    );
    expect(problems.map((problem) => problem.message)).toEqual([
      "@identgineer/fake/custom-elements/idg-fake: defineCustomElement() did not register <idg-fake>",
    ]);
  });

  it("fails when a file of a package imports a package that only a node_modules above the consumer holds", () => {
    const parent = temporary();
    mkdirSync(join(parent, "node_modules", "left-pad"), { recursive: true });
    writeFileSync(
      join(parent, "node_modules", "left-pad", "package.json"),
      '{"name":"left-pad","main":"index.js"}',
    );
    writeFileSync(join(parent, "node_modules", "left-pad", "index.js"), "module.exports = 1;");
    const tarball = elementPackage(true);
    writeFileSync(
      join(tarball.unpackedDirectory, "dist/components/idg-fake.js"),
      "import \"left-pad\";\nexport function defineCustomElement() { customElements.define('idg-fake', class extends HTMLElement {}); }",
    );
    const problems = checkEntryPoints(
      [tarball],
      join(parent, "consumer"),
      compiler,
      options({ define: DEFINE }),
    );
    expect(problems.map((problem) => problem.message)).toContainEqual(
      expect.stringContaining("imports left-pad, which resolved to"),
    );
  });
});
