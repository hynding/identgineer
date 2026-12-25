import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  packageDirectory,
  SHIPPED_PACKAGE_DIRECTORIES,
  type ShippedPackageDirectory,
} from "../scripts/tarball-gate/packages.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

interface Manifest {
  private?: boolean;
  license?: string;
  engines?: { node?: string };
  files?: string[];
  sideEffects?: unknown;
  scripts?: Record<string, string>;
  exports: Record<string, unknown>;
  publishConfig?: { exports?: Record<string, unknown>; main?: string; types?: string };
}

const manifestOf = (directory: ShippedPackageDirectory): Manifest =>
  JSON.parse(readFileSync(join(packageDirectory(directory), "package.json"), "utf8")) as Manifest;

// Entries this repository's own tooling imports from the workspace and that are not published: the
// build scripts, a generator, and the helpers the browser suites share. A new one is added here on
// purpose, which is what keeps a script from reaching users by being added to `exports`.
const WORKSPACE_ONLY_ENTRIES: Partial<Record<ShippedPackageDirectory, readonly string[]>> = {
  components: [
    "./button-look",
    "./css-whitespace",
    "./bundles",
    "./stencil-workspace-sources",
    "./browser/drawn-screenshot",
    "./browser/without-calc-size",
    "./browser/without-style-queries",
  ],
};

describe.each(SHIPPED_PACKAGE_DIRECTORIES)("the manifest of %s", (directory) => {
  const manifest = manifestOf(directory);
  const published = manifest.publishConfig?.exports ?? {};

  it("is still private: the release task is the one that removes that", () => {
    expect(manifest.private).toBe(true);
  });

  it("publishes an entry only for a key the workspace resolves too, so the repository tests what it ships", () => {
    expect(Object.keys(manifest.exports)).toEqual(expect.arrayContaining(Object.keys(published)));
  });

  it("leaves out of the published entries exactly the workspace-only ones it names", () => {
    const left = Object.keys(manifest.exports).filter((key) => !(key in published));
    expect(left).toEqual(WORKSPACE_ONLY_ENTRIES[directory] ?? []);
  });

  it("points no published entry at source, and leads every published type entry with types", () => {
    for (const [key, value] of Object.entries(published)) {
      const text = JSON.stringify(value);
      expect(text, key).not.toMatch(/\/src\/|(?<!\.d)\.tsx?"/);
      if (typeof value === "object")
        expect(Object.keys(value as Record<string, unknown>)[0], key).toBe("types");
    }
  });

  it("ships only built folders", () => {
    expect(manifest.files?.every((entry) => ["dist", "loader"].includes(entry))).toBe(true);
  });

  it("says whether importing it has side effects", () => {
    expect(manifest.sideEffects).toBeDefined();
  });

  it("has a licence, and a LICENSE file that is the repository's own", () => {
    expect(manifest.license).toBe("MIT");
    expect(readFileSync(join(packageDirectory(directory), "LICENSE"), "utf8")).toBe(
      readFileSync(join(ROOT, "LICENSE"), "utf8"),
    );
  });

  it("runs nothing when it is installed or packed", () => {
    const scripts = Object.keys(manifest.scripts ?? {});
    expect(
      scripts.filter((name) => /^(pre|post)?(install|pack|publish|prepare)/.test(name)),
    ).toEqual([]);
  });

  // A user of a package needs less than the repository does: building the Angular package is what
  // needs Node 22.22.3. 22.13 is what the packages state, not a version CI runs: CI runs the newest
  // Node 22, and the tarball gate's import check needs 22.15.
  it("states the oldest Node the packages support, 22.13", () => {
    expect(manifest.engines?.node).toBe(">=22.13");
  });
});

// The page that lists what users can import is held to the manifests, so it cannot drift from them.
describe("docs/PACKAGES.md", () => {
  const page = readFileSync(join(ROOT, "docs/PACKAGES.md"), "utf8");

  it.each(SHIPPED_PACKAGE_DIRECTORIES)("lists every published entry of %s", (directory) => {
    const manifest = manifestOf(directory);
    for (const key of Object.keys(manifest.publishConfig?.exports ?? {})) {
      const specifier = `@identgineer/${directory}${key === "." ? "" : key.slice(1)}`;
      expect(page, specifier).toContain(`\`${specifier}\``);
    }
  });

  it.each(SHIPPED_PACKAGE_DIRECTORIES)("lists every workspace-only entry of %s", (directory) => {
    for (const key of WORKSPACE_ONLY_ENTRIES[directory] ?? []) {
      expect(page, key).toContain(`\`@identgineer/${directory}${key.slice(1)}\``);
    }
  });

  it("says the scope is a placeholder and what the licence decision is", () => {
    expect(page).toMatch(/placeholder/i);
    expect(page).toMatch(/Open decisions/);
  });
});
