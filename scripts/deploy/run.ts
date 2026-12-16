// The deploy, as the Deploy workflow runs it (docs/DEPLOY.md):
//
//   node scripts/deploy/run.ts deploy <site|backend> <folder>    upload, check, switch, health check
//   node scripts/deploy/run.ts rollback <site|backend> [<id>]     switch to previous (or <id>), check
//   node scripts/deploy/run.ts digest <folder>                    the tree's digest, for the build job
//   node scripts/deploy/run.ts package-backend <app> <folder>     the backend release, from a built app
//   node scripts/deploy/run.ts plan                               a dry run of every step, locally
//
// The settings come from the environment (scripts/deploy/settings.ts): DEPLOY_ENVIRONMENT, the
// DEPLOY_* settings, DRY_RUN (a dry run unless exactly "false"), DEPLOY_COMMIT or GITHUB_SHA, and
// for a deploy EXPECTED_DIGEST (the build job's digest of the tree). The key is written to
// $RUNNER_TEMP/deploy-ssh for the run alone and removed when it ends, whatever happens.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dryRunFrom, liveRefusals, readDeployConfig, type DeployConfig } from "./config.ts";
import { deployBackend, deploySite, rollback, type DeployContext } from "./deploy.ts";
import { checkHealth } from "./health.ts";
import { localManifest, manifestDigest } from "./manifest.ts";
import { packageBackend } from "./package-backend.ts";
import { releaseId } from "./release-id.ts";
import { DryRunTransport, GateRemote } from "./remote.ts";
import { HEALTH, KEEP_RELEASES } from "./settings.ts";
import { SshTransport, type SshTarget, type Transport } from "./transport.ts";
import { checkedReleaseId, checkedTarget, type Target } from "./validate.ts";

const USAGE =
  "usage: run.ts deploy <site|backend> <folder> | rollback <site|backend> [<release id>] | digest <folder> | package-backend <app> <folder> | plan";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const environment = process.env;
const log = (line: string): void => {
  console.log(line);
};

function commit(): string {
  const given = environment.DEPLOY_COMMIT ?? environment.GITHUB_SHA ?? "";
  if (given !== "") return given;
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  return head.stdout.trim();
}

type Operation =
  | {
      readonly kind: "deploy";
      readonly target: Target;
      readonly directory: string;
      readonly id: string;
    }
  | { readonly kind: "rollback"; readonly target: Target; readonly to: string | undefined };

async function perform(
  operation: Operation,
  config: DeployConfig,
  transport: Transport,
  live: boolean,
): Promise<void> {
  const context: DeployContext = {
    remote: new GateRemote(transport),
    log,
    health: (expectation) => {
      if (live) return checkHealth(expectation, { ...HEALTH, log });
      log(
        `  would ask ${expectation.url.href} for ${String(expectation.status)}${Object.keys(expectation.headers).length > 0 ? ` with ${Object.keys(expectation.headers).join(", ")}` : ""}`,
      );
      return Promise.resolve([]);
    },
    keepReleases: KEEP_RELEASES,
  };
  if (operation.kind === "rollback") {
    await rollback(context, {
      target: operation.target,
      to: operation.to,
      siteUrl: config.siteUrl,
      backendUrl: config.backendUrl,
    });
  } else if (operation.target === "site") {
    await deploySite(context, {
      id: operation.id,
      directory: operation.directory,
      siteUrl: config.siteUrl,
    });
  } else {
    await deployBackend(context, {
      id: operation.id,
      directory: operation.directory,
      backendUrl: config.backendUrl,
    });
  }
}

/** Writes the key and the known hosts for this run alone, readable by its owner only. */
function withKey<T>(config: DeployConfig, use: (target: SshTarget) => Promise<T>): Promise<T> {
  const directory = join(environment.RUNNER_TEMP ?? tmpdir(), "deploy-ssh");
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { mode: 0o700 });
  const keyFile = join(directory, "key");
  const knownHostsFile = join(directory, "known_hosts");
  const ending = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);
  const run = async (): Promise<T> => {
    writeFileSync(keyFile, ending(config.sshKey ?? ""), { mode: 0o600, flag: "wx" });
    writeFileSync(knownHostsFile, ending(config.knownHosts), { mode: 0o600, flag: "wx" });
    return use({
      host: config.host,
      port: config.port,
      user: config.user,
      keyFile,
      knownHostsFile,
    });
  };
  return run().finally(() => {
    rmSync(directory, { recursive: true, force: true });
  });
}

/** The operation is made only once a live run is known to be allowed, so a refusal comes first. */
async function deployOrRollback(makeOperation: () => Operation, dryRun: boolean): Promise<void> {
  const config = readDeployConfig(environment);
  const refusals = liveRefusals(config);
  if (!dryRun && refusals.length > 0) {
    throw new Error(
      `A live run on ${config.environment} is refused:\n${refusals.map((reason) => `  - ${reason}`).join("\n")}`,
    );
  }
  const operation = makeOperation();
  const what =
    operation.kind === "deploy"
      ? `Deploy of the ${operation.target} release ${operation.id} to ${config.environment}`
      : `Rollback of the ${operation.target} on ${config.environment}`;
  if (dryRun) {
    log(`${what}: a dry run. Nothing connects; a live run would send:`);
    const target = {
      host: config.host,
      port: config.port,
      user: config.user,
      keyFile: "",
      knownHostsFile: "",
    };
    await perform(operation, config, new DryRunTransport(target, log, localManifest), false);
    log(
      refusals.length === 0
        ? "A live run would go ahead with these settings."
        : `A live run would be refused now:\n${refusals.map((reason) => `  - ${reason}`).join("\n")}`,
    );
    return;
  }
  log(`${what}: live.`);
  await withKey(config, (target) => perform(operation, config, new SshTransport(target), true));
}

function deployOperation(target: Target, folder: string, dryRun: boolean): Operation {
  const directory = resolve(folder);
  const digest = manifestDigest(localManifest(directory));
  const expected = environment.EXPECTED_DIGEST ?? "";
  if (!dryRun && expected === "")
    throw new Error(
      "EXPECTED_DIGEST is not set: a live deploy takes only a tree the build job checked",
    );
  if (expected !== "" && expected !== digest) {
    throw new Error(
      `${directory} is not the tree the build job checked (digest ${digest}, expected ${expected})`,
    );
  }
  log(`${directory}: digest ${digest}`);
  return { kind: "deploy", target, directory, id: releaseId(commit(), new Date()) };
}

async function plan(): Promise<void> {
  const site = join(ROOT, "apps/site/www");
  const backend = join(ROOT, "cms/generated/deploy/backend");
  for (const [target, directory, hint] of [
    ["site", site, 'pnpm --filter "@identgineer/site..." build'],
    [
      "backend",
      backend,
      "node scripts/deploy/run.ts package-backend <built app> cms/generated/deploy/backend",
    ],
  ] as const) {
    if (existsSync(directory))
      await deployOrRollback(() => deployOperation(target, directory, true), true);
    else log(`No ${target} to plan a deploy of at ${directory}: ${hint} first.`);
    log("");
    await deployOrRollback(() => ({ kind: "rollback", target, to: undefined }), true);
    log("");
  }
}

async function main(): Promise<void> {
  const [command, first, second, ...rest] = process.argv.slice(2);
  const dryRun = dryRunFrom(environment.DRY_RUN);
  if (rest.length > 0) throw new Error(USAGE);
  switch (command) {
    case "deploy": {
      if (first === undefined || second === undefined) throw new Error(USAGE);
      const target = checkedTarget(first);
      await deployOrRollback(() => deployOperation(target, second, dryRun), dryRun);
      return;
    }
    case "rollback": {
      if (first === undefined) throw new Error(USAGE);
      const target = checkedTarget(first);
      const to = second === undefined || second === "" ? undefined : checkedReleaseId(second);
      await deployOrRollback(() => ({ kind: "rollback", target, to }), dryRun);
      return;
    }
    case "digest":
      if (first === undefined || second !== undefined) throw new Error(USAGE);
      log(manifestDigest(localManifest(resolve(first))));
      return;
    case "package-backend":
      if (first === undefined || second === undefined) throw new Error(USAGE);
      packageBackend(resolve(first), resolve(second), log);
      return;
    case "plan":
      environment.DEPLOY_ENVIRONMENT ??= "staging";
      await plan();
      return;
    default:
      throw new Error(USAGE);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
