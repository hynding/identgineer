import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SHIPPED_PACKAGE_DIRECTORIES } from "../tarball-gate/packages.ts";
import { verifyChecksums } from "./checksums.ts";
import { publishRefusals } from "./guard.ts";
import type { ReleaseSettings } from "./settings.ts";
import { readPackedManifest, tarballFileName, type PackedManifest } from "./tarball.ts";

export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: { readonly cwd: string; readonly env?: Readonly<Record<string, string>> },
) => { readonly status: number | null; readonly stdout: string };

/**
 * The variables npm is given besides PATH and HOME: what npm 11 reads in GitHub Actions to get an
 * OIDC token and exchange it (lib/utils/oidc.js and @sigstore/sign: ACTIONS_ID_TOKEN_REQUEST_URL
 * and _TOKEN; ci-info: GITHUB_ACTIONS) and to write the provenance statement
 * (libnpmpublish/lib/provenance.js). Nothing else reaches npm: no `npm_config_*`, which beats
 * every configuration file (`npm_config_globalconfig` even beats `--globalconfig`), and no token.
 */
export const NPM_ENVIRONMENT = [
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_URL",
  "GITHUB_ACTIONS",
  "GITHUB_EVENT_NAME",
  "GITHUB_REF",
  "GITHUB_REPOSITORY",
  "GITHUB_REPOSITORY_ID",
  "GITHUB_REPOSITORY_OWNER_ID",
  "GITHUB_RUN_ATTEMPT",
  "GITHUB_RUN_ID",
  "GITHUB_SERVER_URL",
  "GITHUB_SHA",
  "GITHUB_WORKFLOW_REF",
  "RUNNER_ENVIRONMENT",
] as const;

function npmEnvironment(
  environment: PublishOptions["environment"],
  home: string,
): Record<string, string> {
  const kept: Record<string, string> = { PATH: environment.PATH ?? "", HOME: home };
  for (const name of NPM_ENVIRONMENT) {
    const value = environment[name];
    if (value !== undefined) kept[name] = value;
  }
  return kept;
}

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
 * npm as the release runs it: in an empty folder of its own, which is also its home, with a user
 * configuration that names only the registry, an empty global one, and only the environment
 * NPM_ENVIRONMENT lists, so no `.npmrc` in the checkout, above it or in the home folder, and no
 * variable, can choose where npm publishes or what it publishes with. (npm reads a project
 * `.npmrc` from the nearest folder with a package.json, which is this one.) The folder is removed
 * afterwards.
 */
function isolatedNpm<T>(
  options: PublishOptions,
  use: (npm: (args: readonly string[]) => ReturnType<CommandRunner>, home: string) => T,
): T {
  const folder = mkdtempSync(join(tmpdir(), "identgineer-npm-"));
  try {
    writeFileSync(join(folder, "package.json"), "{}\n");
    writeFileSync(join(folder, "user.npmrc"), `registry=${options.settings.registry}\n`);
    writeFileSync(join(folder, "global.npmrc"), "");
    const flags = [
      "--userconfig",
      join(folder, "user.npmrc"),
      "--globalconfig",
      join(folder, "global.npmrc"),
    ];
    const env = npmEnvironment(options.environment, folder);
    return use((args) => options.run("npm", [...args, ...flags], { cwd: folder, env }), folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * What npm wrote to its debug logs, each under its file's name: they are in its home, which is
 * removed once npm has run, so a failed publish puts them in the job's log. npm writes them with
 * its secrets redacted.
 */
function debugLogs(home: string): string[] {
  const folder = join(home, ".npm", "_logs");
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((file) => file.endsWith(".log"))
    .sort()
    .map(
      (file) => `npm's debug log, ${file}:\n${readFileSync(join(folder, file), "utf8").trimEnd()}`,
    );
}

/** The integrity npm gives a tarball: sha512- and the base64 SHA-512 of its bytes. */
function integrityOf(path: string): string {
  return `sha512-${createHash("sha512").update(readFileSync(path)).digest("base64")}`;
}

function errorCode(stdout: string): string {
  try {
    const parsed = JSON.parse(stdout) as { error?: { code?: unknown } };
    return typeof parsed.error?.code === "string" ? parsed.error.code : "no error code";
  } catch {
    return "no error code";
  }
}

/**
 * The tarballs a real publish still has to publish. A version already on the registry with the
 * same bytes was published by an earlier run that stopped part way, and is skipped; one with other
 * bytes, or one the registry cannot answer for, stops the whole release before anything publishes.
 */
function unpublished(
  tarballs: readonly Tarball[],
  npm: (args: readonly string[]) => ReturnType<CommandRunner>,
  registry: string,
  log: (line: string) => void,
): Tarball[] {
  const problems: string[] = [];
  const remaining = tarballs.filter(({ path, manifest }) => {
    const id = `${manifest.name}@${manifest.version}`;
    const view = npm(["view", id, "dist.integrity", "--json", "--registry", registry]);
    if (view.status !== 0) {
      const code = errorCode(view.stdout);
      if (code === "E404") return true;
      problems.push(`could not tell whether ${id} is on the registry: ${code}`);
      return false;
    }
    let published: unknown;
    try {
      published = JSON.parse(view.stdout);
    } catch {
      published = undefined;
    }
    if (published === integrityOf(path)) {
      log(`${id} is already on the registry with this tarball's integrity: skipped`);
    } else {
      problems.push(`${id} is already on the registry with other contents (${String(published)})`);
    }
    return false;
  });
  if (problems.length > 0) {
    throw new Error(`The publish is refused:\n${problems.map((line) => `  - ${line}`).join("\n")}`);
  }
  return remaining;
}

/**
 * Publishes the tarballs the pack job packed and gated, after checking they are those bytes. A dry
 * run asks npm for `--dry-run` of each, offline, and only reports what would stop a real one; a real
 * publish stops before npm publishes anything when the guard refuses, and skips what an earlier run
 * already published, so a run that stopped part way can be run again.
 */
export function publishRelease(options: PublishOptions): { refusals: string[] } {
  const files = verifyChecksums(options.directory, options.expectedSums);
  const tarballs = releaseTarballs(options.directory, files, options.settings.scope);
  const { registry, scope } = options.settings;
  return isolatedNpm(options, (npm, home) => {
    const printed = (args: readonly string[]): string => npm(args).stdout.trim();
    const refusals = publishRefusals(
      {
        ref: options.ref,
        npmVersion: printed(["--version"]),
        npmRegistries: {
          registry: printed(["config", "get", "registry"]),
          scoped: printed(["config", "get", `${scope}:registry`]),
        },
        environment: options.environment,
        manifests: tarballs.map((tarball) => tarball.manifest),
      },
      options.settings,
    );
    if (!options.dryRun && refusals.length > 0) {
      throw new Error(
        `The publish is refused:\n${refusals.map((line) => `  - ${line}`).join("\n")}`,
      );
    }
    const toPublish = options.dryRun ? tarballs : unpublished(tarballs, npm, registry, options.log);
    for (const { path, manifest } of toPublish) {
      const args = [
        "publish",
        path,
        "--provenance",
        "--access",
        "public",
        "--registry",
        registry,
        ...(options.dryRun ? ["--dry-run", "--offline"] : []),
      ];
      options.log(`npm ${args.join(" ")}`);
      if (npm(args).status !== 0) {
        for (const line of debugLogs(home)) options.log(line);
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
  });
}
