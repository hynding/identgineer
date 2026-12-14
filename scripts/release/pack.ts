import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  packageDirectory,
  packageName,
  REPOSITORY_ROOT,
  SHIPPED_PACKAGE_DIRECTORIES,
} from "../tarball-gate/packages.ts";
import { writeChecksums } from "./checksums.ts";
import { parseLockfile } from "./lockfile.ts";
import { packageSbom, sbomFileName, type WorkspacePackage } from "./sbom.ts";
import { readPackedManifest, tarballFileName } from "./tarball.ts";

export interface PackOptions {
  /** A folder that does not exist yet, or is empty: the release is written there. */
  readonly outDirectory: string;
  /** The gate's record: each package's name with the SHA-256 of the tarball it checked. */
  readonly gated: Readonly<Record<string, string>>;
}

/** Every workspace package by its importer path, from the `<folder>/*` globs of pnpm-workspace.yaml. */
export function workspacePackages(): Map<string, WorkspacePackage> {
  const workspace = parseLockfile(
    readFileSync(join(REPOSITORY_ROOT, "pnpm-workspace.yaml"), "utf8"),
    "pnpm-workspace.yaml",
  );
  const globs = workspace.packages;
  if (!Array.isArray(globs)) throw new Error("pnpm-workspace.yaml lists no packages");
  const packages = new Map<string, WorkspacePackage>();
  for (const glob of globs) {
    if (typeof glob !== "string" || !/^[a-z]+\/\*$/.test(glob)) {
      throw new Error(`pnpm-workspace.yaml: ${JSON.stringify(glob)} is not a "<folder>/*" glob`);
    }
    const parent = glob.slice(0, -2);
    for (const entry of readdirSync(join(REPOSITORY_ROOT, parent), { withFileTypes: true })) {
      const manifest = join(REPOSITORY_ROOT, parent, entry.name, "package.json");
      if (!entry.isDirectory() || !existsSync(manifest)) continue;
      const { name, version } = JSON.parse(readFileSync(manifest, "utf8")) as WorkspacePackage;
      packages.set(`${parent}/${entry.name}`, { name, version });
    }
  }
  return packages;
}

function packOnce(directory: string, outDirectory: string): string {
  const before = new Set(readdirSync(outDirectory));
  const run = spawnSync("pnpm", ["pack", "--pack-destination", outDirectory], {
    cwd: directory,
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`pnpm pack failed in ${directory}:\n${run.stderr}`);
  const written = readdirSync(outDirectory).filter((name) => !before.has(name));
  if (written.length !== 1 || written[0] === undefined) {
    throw new Error(
      `pnpm pack in ${directory} wrote ${String(written.length)} files, not one tarball`,
    );
  }
  return written[0];
}

/**
 * Packs every shipped package once into the release folder, and keeps a tarball only when its
 * SHA-256 is the one the gate recorded for that package; then writes an SBOM beside each tarball and
 * the checksums of every file. Returns what it packed, in build order.
 */
export function packRelease(options: PackOptions): { name: string; file: string }[] {
  const { outDirectory, gated } = options;
  if (existsSync(outDirectory) && readdirSync(outDirectory).length > 0) {
    throw new Error(`${outDirectory} is not empty: a release is packed into an empty folder`);
  }
  mkdirSync(outDirectory, { recursive: true });
  const lockfile = parseLockfile(readFileSync(join(REPOSITORY_ROOT, "pnpm-lock.yaml"), "utf8"));
  const workspace = workspacePackages();
  const packed = SHIPPED_PACKAGE_DIRECTORIES.map((directory) => {
    const name = packageName(directory);
    const expected = gated[name];
    if (expected === undefined) throw new Error(`${name} was not checked by the gate`);
    const file = packOnce(packageDirectory(directory), outDirectory);
    const bytes = readFileSync(join(outDirectory, file));
    if (createHash("sha256").update(bytes).digest("hex") !== expected) {
      throw new Error(`${name}: ${file} is not the tarball the gate checked (its SHA-256 differs)`);
    }
    const manifest = readPackedManifest(bytes);
    if (manifest.name !== name || file !== tarballFileName(manifest.name, manifest.version)) {
      throw new Error(`${file} holds ${manifest.name}@${manifest.version}, not ${name}`);
    }
    const sbom = packageSbom({
      lockfile,
      importer: `packages/${directory}`,
      manifest,
      tarballSha512: createHash("sha512").update(bytes).digest("hex"),
      workspace,
    });
    writeFileSync(
      join(outDirectory, sbomFileName(manifest.name, manifest.version)),
      `${JSON.stringify(sbom, null, 2)}\n`,
    );
    return { name, file };
  });
  writeChecksums(outDirectory);
  return packed;
}
