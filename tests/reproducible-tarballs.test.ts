import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import {
  packageDirectory,
  SHIPPED_PACKAGE_DIRECTORIES,
  type ShippedPackageDirectory,
} from "../scripts/tarball-gate/packages.ts";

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

/** The packed package.json, read from the tar stream (its 512-byte headers, then the file). */
function packedManifest(tarball: Buffer): Record<string, unknown> {
  const tar = gunzipSync(tarball);
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const name = tar.toString("utf8", offset, offset + 100).replace(/\0.*$/s, "");
    const size = Number.parseInt(tar.toString("utf8", offset + 124, offset + 136).trim(), 8);
    if (name === "") break;
    if (name === "package/package.json") {
      return JSON.parse(tar.toString("utf8", offset + 512, offset + 512 + size)) as Record<
        string,
        unknown
      >;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error("no package/package.json in the tarball");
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
      const packed = packedManifest(pack(directory));
      for (const field of DEPENDENCY_FIELDS) {
        const written = source[field];
        if (written === undefined) continue;
        expect(Object.keys(packed[field] as object), field).toEqual(Object.keys(written as object));
      }
    },
    TIMEOUT,
  );
});
