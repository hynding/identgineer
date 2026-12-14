import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHIPPED_PACKAGE_DIRECTORIES } from "../tarball-gate/packages.ts";
import { verifyChecksums } from "./checksums.ts";
import { publishRefusals } from "./guard.ts";
import type { ReleaseSettings } from "./settings.ts";
import { readPackedManifest, tarballFileName, type PackedManifest } from "./tarball.ts";

export type CommandRunner = (
  command: string,
  args: readonly string[],
) => { readonly status: number | null; readonly stdout: string };

export interface PublishOptions {
  /** The release folder the pack job uploaded: tarballs, SBOMs and SHA256SUMS. */
  readonly directory: string;
  readonly dryRun: boolean;
  /** The SHA-256 of SHA256SUMS that the pack job reported as its output. */
  readonly expectedSums: string;
  readonly ref: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly settings: ReleaseSettings;
  readonly run: CommandRunner;
  readonly log: (line: string) => void;
}

/** A dry run unless DRY_RUN is exactly "false": anything unclear is refused, never read as real. */
export function dryRunFrom(value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "true") return true;
  if (value === "false") return false;
  throw new Error(`DRY_RUN must be "true" or "false", not ${JSON.stringify(value)}`);
}

interface Tarball {
  readonly path: string;
  readonly manifest: PackedManifest;
}

/** The release's tarballs in build order: exactly one for each shipped package, named as packed. */
function releaseTarballs(directory: string, files: readonly string[], scope: string): Tarball[] {
  const tarballs = files
    .filter((file) => file.endsWith(".tgz"))
    .map((file) => {
      const path = join(directory, file);
      const manifest = readPackedManifest(readFileSync(path));
      if (file !== tarballFileName(manifest.name, manifest.version)) {
        throw new Error(
          `${file} holds ${manifest.name}@${manifest.version}, not what its name says`,
        );
      }
      return { path, manifest };
    });
  const found = tarballs.map((tarball) => tarball.manifest.name);
  const wanted = SHIPPED_PACKAGE_DIRECTORIES.map((name) => `${scope}/${name}`);
  const missing = wanted.filter((name) => !found.includes(name));
  const unexpected = found.filter(
    (name, index) => !wanted.includes(name) || found.indexOf(name) !== index,
  );
  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      `the release must hold one tarball for each shipped package: missing ${missing.join(", ") || "none"}; unexpected ${unexpected.join(", ") || "none"}`,
    );
  }
  return wanted.flatMap((name) => tarballs.filter((tarball) => tarball.manifest.name === name));
}

/**
 * Publishes the tarballs the pack job packed and gated, after checking they are those bytes. A dry
 * run asks npm for `--dry-run` of each and only reports what would stop a real one; a real publish
 * stops before npm runs when the guard refuses.
 */
export function publishRelease(options: PublishOptions): { refusals: string[] } {
  const files = verifyChecksums(options.directory, options.expectedSums);
  const tarballs = releaseTarballs(options.directory, files, options.settings.scope);
  const npmVersion = options.run("npm", ["--version"]).stdout.trim();
  const refusals = publishRefusals(
    {
      ref: options.ref,
      npmVersion,
      environment: options.environment,
      manifests: tarballs.map((tarball) => tarball.manifest),
    },
    options.settings,
  );
  if (!options.dryRun && refusals.length > 0) {
    throw new Error(`The publish is refused:\n${refusals.map((line) => `  - ${line}`).join("\n")}`);
  }
  for (const { path, manifest } of tarballs) {
    const args = [
      "publish",
      path,
      "--provenance",
      "--access",
      "public",
      "--registry",
      options.settings.registry,
      ...(options.dryRun ? ["--dry-run", "--offline"] : []),
    ];
    options.log(`npm ${args.join(" ")}`);
    if (options.run("npm", args).status !== 0) {
      throw new Error(
        `npm publish of ${manifest.name}@${manifest.version} failed; nothing after it ran`,
      );
    }
  }
  if (options.dryRun && refusals.length > 0) {
    options.log(
      `A real publish would be refused now:\n${refusals.map((line) => `  - ${line}`).join("\n")}`,
    );
  }
  return { refusals };
}
