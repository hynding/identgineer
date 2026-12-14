import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { checkEntryPoints, guardNeedsNode } from "./entry-points.ts";
import type { PackedManifest } from "./manifest-check.ts";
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

const angularRequire = createRequire(
  join(import.meta.dirname, "../../packages/angular/package.json"),
);
const angularCore = dirname(angularRequire.resolve("@angular/core/package.json"));
const angularCompiler = angularRequire.resolve("@angular/compiler-cli");

function writePackage(manifest: PackedManifest, files: Record<string, string>): PackedTarball {
  const root = join(temporary(), "package");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
  return {
    unpackedDirectory: root,
    contents: {
      packageName: manifest.name,
      manifest,
      packedBytes: 0,
      files: Object.keys(files).map((path) => ({ path, bytes: 1 })),
      texts: new Map(),
    },
  };
}

/** A package with one directive, declared as a partially compiled Angular library declares it. */
function directivePackage(): PackedTarball {
  return writePackage(
    {
      name: "@identgineer/fake-angular",
      version: "0.0.0",
      type: "module",
      peerDependencies: { "@angular/core": "^22.0.2" },
      exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
    },
    {
      "index.js": "export class IdgFake {}\n",
      "index.d.ts": [
        'import * as i0 from "@angular/core";',
        "export declare class IdgFake {",
        "  value: string;",
        "  static ɵfac: i0.ɵɵFactoryDeclaration<IdgFake, never>;",
        '  static ɵdir: i0.ɵɵDirectiveDeclaration<IdgFake, "idg-fake", never, { "value": { "alias": "value"; "required": false; }; }, {}, never, never, true, never>;',
        "}",
        "",
      ].join("\n"),
    },
  );
}

function component(template: string): string {
  return [
    'import { Component } from "@angular/core";',
    'import { IdgFake } from "@identgineer/fake-angular";',
    '@Component({ selector: "app-page", imports: [IdgFake], template: `',
    "<p></p>",
    template,
    "` })",
    "export class Page {}",
    "",
  ].join("\n");
}

/** A package whose entry throws unless a module of another package has run first. */
function needsSetupPackage(): PackedTarball {
  return writePackage(
    {
      name: "@identgineer/needs-setup",
      version: "0.0.0",
      type: "module",
      exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
    },
    {
      "index.js": 'if (!globalThis.setUp) throw new Error("set up first");\nexport {};\n',
      "index.d.ts": "export {};\n",
    },
  );
}

/** The package `setup-global`, whose `register` module sets the global that the entry above needs. */
const setupGlobal = (() => {
  const root = mkdtempSync(join(tmpdir(), "setup-global-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      name: "setup-global",
      type: "module",
      exports: { "./register": "./register.js" },
    }),
  );
  writeFileSync(join(root, "register.js"), "globalThis.setUp = true;\n");
  return root;
})();
afterAll(() => {
  rmSync(setupGlobal, { recursive: true, force: true });
});

describe("checkEntryPoints", () => {
  it(
    "expands a wildcard entry, resolving and typing it, and registers the element it defines",
    { timeout: 30_000 },
    () => {
      const consumer = join(temporary(), "consumer");
      expect(
        checkEntryPoints([elementPackage(true)], consumer, compiler, options({ define: DEFINE })),
      ).toEqual([]);
    },
  );

  it(
    "fails when defining the element registers no custom element of that tag",
    { timeout: 30_000 },
    () => {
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
    },
  );

  it(
    "fails when a file of a package imports a package that only a node_modules above the consumer holds",
    { timeout: 30_000 },
    () => {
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
    },
  );

  it(
    "type-checks a consumer's own usage of the entries, and fails an error in it",
    { timeout: 30_000 },
    () => {
      const withUsage = (usage: string) => options({ define: DEFINE, usage });
      const run = (usage: string) =>
        checkEntryPoints(
          [elementPackage(true)],
          join(temporary(), "consumer"),
          compiler,
          withUsage(usage),
        );
      expect(
        run(
          'import type { IdgFake } from "@identgineer/fake/custom-elements/idg-fake";\nvoid (null as unknown as IdgFake);',
        ),
      ).toEqual([]);
      expect(
        run(
          'import { IdgFake } from "@identgineer/fake/custom-elements/idg-fake";\nconst n: number = new IdgFake();\nvoid n;',
        ).map((p) => p.message),
      ).toEqual([
        expect.stringContaining("usage.ts(2,7): error TS2322"),
        expect.stringMatching(/usage\.ts\(2,7\): error TS2322.*\(under bundler resolution\)$/s),
      ]);
    },
  );

  it(
    "type-checks every file of usage that it is given, and names the file that fails",
    { timeout: 30_000 },
    () => {
      const run = (usageFiles: Record<string, string>) =>
        checkEntryPoints(
          [elementPackage(true)],
          join(temporary(), "consumer"),
          compiler,
          options({ define: DEFINE, usageFiles }),
        );
      const fine =
        'import { IdgFake } from "@identgineer/fake/custom-elements/idg-fake";\nvoid IdgFake;';
      expect(run({ "first.ts": fine, "second.ts": fine })).toEqual([]);
      expect(
        run({
          "first.ts": fine,
          "second.ts": "const n: number = 'text';\nvoid n;\nexport {};",
        }).map((p) => p.message),
      ).toEqual([
        expect.stringContaining("second.ts(1,7): error TS2322"),
        expect.stringMatching(/second\.ts\(1,7\): error TS2322.*\(under bundler resolution\)$/s),
      ]);
    },
  );

  it(
    "does not take a single-file component for TypeScript: it needs the compiler of Vue, and says so when it has none",
    { timeout: 30_000 },
    () => {
      const found = checkEntryPoints(
        [elementPackage(true)],
        join(temporary(), "consumer"),
        compiler,
        options({ define: DEFINE, usageFiles: { "page.vue": "<template><p /></template>" } }),
      );
      expect(found.map((problem) => problem.message)).toEqual([
        expect.stringContaining(
          "page.vue is a single-file component, and no compiler of Vue was given",
        ),
      ]);
    },
  );

  it(
    "does not take an Angular component for TypeScript: it needs the compiler of Angular, and says so when it has none",
    { timeout: 30_000 },
    () => {
      const found = checkEntryPoints(
        [elementPackage(true)],
        join(temporary(), "consumer"),
        compiler,
        options({ define: DEFINE, usageFiles: { "page.ng.ts": "export {};" } }),
      );
      expect(found.map((problem) => problem.message)).toEqual([
        expect.stringContaining(
          "page.ng.ts is an Angular component, and no compiler of Angular was given",
        ),
      ]);
    },
  );

  it(
    "checks an Angular component's template against a directive of a package, with the lines that must fail marked",
    { timeout: 60_000 },
    () => {
      const run = (template: string) =>
        checkEntryPoints([directivePackage()], join(temporary(), "consumer"), compiler, {
          resolveOnly: ["@identgineer/fake-angular"],
          workspacePackages: ["@identgineer/fake-angular"],
          installedDependency: (name: string) =>
            name === "@angular/core" ? angularCore : undefined,
          usageFiles: { "page.ng.ts": component(template) },
          angularCompiler,
        }).map((problem) => problem.message);
      expect(run('<idg-fake value="text" />')).toEqual([]);
      expect(
        run('<!-- @ng-expect-error TS2322: value is a string -->\n<idg-fake [value]="1" />'),
      ).toEqual([]);
      expect(run('<idg-fake [value]="1" />')).toEqual([
        "templates do not check: page.ng.ts(5): error TS2322: Type 'number' is not assignable to type 'string'.",
        "templates do not check: page.ng.ts(5): error TS2322: Type 'number' is not assignable to type 'string'. (under bundler resolution)",
      ]);
      expect(
        run('<!-- @ng-expect-error TS2322: value is a string -->\n<idg-fake value="text" />'),
      ).toEqual([
        "page.ng.ts(6): expected error TS2322, and the line compiles",
        "page.ng.ts(6): expected error TS2322, and the line compiles (under bundler resolution)",
      ]);
    },
  );

  it(
    "imports a package's entries after the module it says they need, linked into the consumer",
    { timeout: 30_000 },
    () => {
      const run = (preload: Record<string, string> | undefined) =>
        checkEntryPoints([needsSetupPackage()], join(temporary(), "consumer"), compiler, {
          resolveOnly: [],
          workspacePackages: ["@identgineer/needs-setup"],
          installedDependency: (name: string) =>
            name === "setup-global" ? setupGlobal : undefined,
          ...(preload === undefined ? {} : { preload }),
        }).map((problem) => problem.message);
      expect(run({ "@identgineer/needs-setup": "setup-global/register" })).toEqual([]);
      expect(run(undefined)).toEqual([
        "@identgineer/needs-setup resolves but does not import under Node: set up first",
      ]);
    },
  );

  it("says which Node the resolution guard needs, because module.registerHooks came in 22.15", () => {
    expect(guardNeedsNode("22.13.0")).toBe(
      "the entry-point check needs Node 22.15 or newer (module.registerHooks), and this is Node 22.13.0",
    );
    expect(guardNeedsNode("22.14.9")).toContain("22.15");
    expect(guardNeedsNode("22.15.0")).toBeUndefined();
    expect(guardNeedsNode("23.0.0")).toBeUndefined();
  });
});
