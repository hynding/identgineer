import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  packageDirectory,
  SHIPPED_PACKAGE_DIRECTORIES,
  type ShippedPackageDirectory,
} from "../scripts/tarball-gate/packages.ts";
import { readPackedManifest } from "../scripts/release/tarball.ts";

// A release publishes the tarballs the gate checked, and proves it by their checksums, so packing the
// same tree twice has to give the same bytes. pnpm writes a dependency field's keys in the order its
// asynchronous rewrite of `workspace:` ranges happens to finish, which varied between runs.
const PACKS = 4;
const TIMEOUT = 120_000;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function pack(directory: ShippedPackageDirectory): Buffer {
  const destination = mkdtempSync(join(tmpdir(), "identgineer-reproducible-"));
  scratch.push(destination);
  const run = spawnSync("pnpm", ["pack", "--pack-destination", destination], {
    cwd: packageDirectory(directory),
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`pnpm pack failed in ${directory}:\n${run.stderr}`);
  const [tarball] = readdirSync(destination).filter((name) => name.endsWith(".tgz"));
  if (tarball === undefined) throw new Error(`pnpm pack wrote no tarball for ${directory}`);
  return readFileSync(join(destination, tarball));
}

describe.each(SHIPPED_PACKAGE_DIRECTORIES)("the tarball of %s", (directory) => {
  it(
    `is the same bytes each time it is packed (${String(PACKS)} packs)`,
    () => {
      const tarballs = Array.from({ length: PACKS }, () => pack(directory));
      for (const tarball of tarballs.slice(1)) {
        expect(tarball.equals(tarballs[0] ?? Buffer.alloc(0))).toBe(true);
      }
    },
    TIMEOUT,
  );

  it(
    "keeps every dependency field in the order the workspace manifest writes it",
    () => {
      const source = JSON.parse(
        readFileSync(join(packageDirectory(directory), "package.json"), "utf8"),
      ) as Record<string, unknown>;
      const packed = readPackedManifest(pack(directory)) as unknown as Record<string, unknown>;
      for (const field of DEPENDENCY_FIELDS) {
        const written = source[field];
        if (written === undefined) continue;
        expect(Object.keys(packed[field] as object), field).toEqual(Object.keys(written as object));
      }
      // pnpm applies publishConfig while packing and drops it; one left in a tarball would still
      // steer npm's publish (a tag, a registry), and the release refuses it.
      expect(packed).not.toHaveProperty("publishConfig");
    },
    TIMEOUT,
  );
});

type Manifest = Record<string, Record<string, string> | string>;
const { hooks } = createRequire(import.meta.url)("../.pnpmfile.cjs") as {
  hooks: { beforePacking: (manifest: Manifest, directory: string) => Manifest };
};

// No shipped package has a workspace peer today, so the packs above cannot show the hook keeps peer
// dependencies in order; a manifest made for it can.
describe("the pack hook", () => {
  it("puts every dependency field, peer dependencies too, back in the workspace manifest's order, with anything added after it, sorted", () => {
    const directory = mkdtempSync(join(tmpdir(), "identgineer-pnpmfile-"));
    scratch.push(directory);
    const source = {
      name: "@x/a",
      dependencies: { zeta: "workspace:^", alpha: "1.0.0" },
      peerDependencies: { "@x/z": "workspace:^", "@x/b": "workspace:^", react: "^19.0.0" },
    };
    writeFileSync(join(directory, "package.json"), JSON.stringify(source));
    const packed = hooks.beforePacking(
      {
        name: "@x/a",
        dependencies: { alpha: "1.0.0", zeta: "^2.0.0" },
        peerDependencies: {
          react: "^19.0.0",
          "@x/b": "^1.0.0",
          added: "1",
          "@x/z": "^3.0.0",
          aardvark: "1",
        },
      },
      directory,
    );
    expect(Object.keys(packed.dependencies as object)).toEqual(["zeta", "alpha"]);
    expect(Object.keys(packed.peerDependencies as object)).toEqual([
      "@x/z",
      "@x/b",
      "react",
      "aardvark",
      "added",
    ]);
    expect(packed.peerDependencies).toEqual({
      "@x/z": "^3.0.0",
      "@x/b": "^1.0.0",
      react: "^19.0.0",
      aardvark: "1",
      added: "1",
    });
  });
});
