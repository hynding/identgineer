import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { PackedManifest } from "./manifest-check.ts";
import type { PackedFile } from "./problem.ts";
import type { TarballContents } from "./gate.ts";

export interface PackedTarball {
  readonly contents: TarballContents;
  /** The folder the tarball was unpacked into: what a user's package manager would put in node_modules. */
  readonly unpackedDirectory: string;
}

export interface PackedTarballFile extends PackedTarball {
  /** The tarball itself, which the gate's --record names by its SHA-256. */
  readonly tarball: string;
}

const TEXT_EXTENSIONS =
  /\.(js|mjs|cjs|ts|mts|cts|json|css|md|html|svg|txt|ya?ml|map)$|(^|\/)LICENSE$/;
const LARGEST_TEXT_FILE = 8 * 1024 * 1024;

function run(command: string, args: readonly string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed in ${cwd} (${String(result.status)}):\n${result.stderr}${result.stdout}`,
    );
  }
  return result.stdout;
}

function listFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

/** Packs the package exactly as a publish would, and reads what is inside the tarball. */
export function packPackage(
  packageDirectory: string,
  name: string,
  workDirectory: string,
): PackedTarballFile {
  const slug = name.replace("@", "").replace("/", "-");
  const tarballs = join(workDirectory, "tarballs");
  const unpackedDirectory = join(workDirectory, "unpacked", slug);
  mkdirSync(tarballs, { recursive: true });
  mkdirSync(unpackedDirectory, { recursive: true });
  run("pnpm", ["pack", "--pack-destination", tarballs], packageDirectory);
  const tarball = join(tarballs, `${slug}-${readVersion(packageDirectory)}.tgz`);
  run("tar", ["-xzf", tarball, "-C", unpackedDirectory, "--strip-components=1"], workDirectory);

  const files: PackedFile[] = [];
  const texts = new Map<string, string>();
  for (const absolute of listFiles(unpackedDirectory)) {
    const path = relative(unpackedDirectory, absolute).split(sep).join("/");
    if (lstatSync(absolute).isSymbolicLink()) {
      throw new Error(`${name}: ${path} is a symbolic link in the tarball`);
    }
    const bytes = statSync(absolute).size;
    files.push({ path, bytes });
    if (TEXT_EXTENSIONS.test(path) && bytes <= LARGEST_TEXT_FILE) {
      texts.set(path, readFileSync(absolute, "utf8"));
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = JSON.parse(
    readFileSync(join(unpackedDirectory, "package.json"), "utf8"),
  ) as PackedManifest;
  return {
    unpackedDirectory,
    tarball,
    contents: { packageName: name, manifest, packedBytes: statSync(tarball).size, files, texts },
  };
}

function readVersion(packageDirectory: string): string {
  const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8")) as {
    version: string;
  };
  return manifest.version;
}
