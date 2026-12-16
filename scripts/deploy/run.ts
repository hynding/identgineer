// The deploy, as the Deploy workflow runs it (docs/DEPLOY.md):
//
//   node scripts/deploy/run.ts deploy <site|backend|both> <folder>  upload, check, switch, health check
//       the releases are <folder>/site and <folder>/backend; with both, the backend goes first
//   node scripts/deploy/run.ts rollback <site|backend|both> [<id>]   to previous, or to the release <id>
//   node scripts/deploy/run.ts digest <folder>                       a tree's digest, for the build job
//   node scripts/deploy/run.ts package-backend <app> <folder>        the backend release, from a built app
//   node scripts/deploy/run.ts plan                                  a dry run of every step, here
//
// The settings come from the environment (scripts/deploy/settings.ts): DEPLOY_ENVIRONMENT, the
// DEPLOY_* settings, DRY_RUN (a dry run unless exactly "false"), DEPLOY_COMMIT or GITHUB_SHA, and for
// a deploy EXPECTED_SITE_DIGEST and EXPECTED_BACKEND_DIGEST (the build jobs' digests of the trees).
// The key is written to $RUNNER_TEMP/deploy-ssh for the run alone and removed when it ends.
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
  "usage: run.ts deploy <site|backend|both> <folder> | rollback <site|backend|both> [<release id>] | digest <folder> | package-backend <app> <folder> | plan";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const environment = process.env;
const log = (line: string): void => {
  console.log(line);
};

type Step =
  | {
      readonly kind: "deploy";
      readonly target: Target;
      readonly directory: string;
      readonly id: string;
    }
  | { readonly kind: "rollback"; readonly target: Target; readonly to: string | undefined };

/** The targets named, the backend first: the site may need what a new backend serves. */
function targetsOf(value: string): Target[] {
  return value === "both" ? ["backend", "site"] : [checkedTarget(value)];
}

function commit(): string {
  const given = environment.DEPLOY_COMMIT ?? environment.GITHUB_SHA ?? "";
  if (given !== "") return given;
  return spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
}

async function perform(
  step: Step,
  config: DeployConfig,
  transport: Transport,
  live: boolean,
): Promise<void> {
  const context: DeployContext = {
    remote: new GateRemote(transport),
    log,
    health: (expectation) => {
      if (live) return checkHealth(expectation, { ...HEALTH, log });
      const headers = Object.keys(expectation.headers);
      log(
        `  would ask ${expectation.url.href} for ${String(expectation.status)}${headers.length > 0 ? ` with ${headers.join(", ")}` : ""}`,
      );
      return Promise.resolve([]);
    },
    keepReleases: KEEP_RELEASES,
  };
  const { siteUrl, backendUrl } = config;
  if (step.kind === "rollback")
    await rollback(context, { target: step.target, to: step.to, siteUrl, backendUrl });
  else if (step.target === "site")
    await deploySite(context, { id: step.id, directory: step.directory, siteUrl });
  else await deployBackend(context, { id: step.id, directory: step.directory, backendUrl });
}

/** Writes the key and the known hosts for this run alone, readable by their owner only. */
function withKey(config: DeployConfig, use: (target: SshTarget) => Promise<void>): Promise<void> {
  const directory = join(environment.RUNNER_TEMP ?? tmpdir(), "deploy-ssh");
  const keyFile = join(directory, "key");
  const knownHostsFile = join(directory, "known_hosts");
  const ending = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);
  const run = async (): Promise<void> => {
    rmSync(directory, { recursive: true, force: true });
    mkdirSync(directory, { mode: 0o700 });
    writeFileSync(keyFile, ending(config.sshKey ?? ""), { mode: 0o600, flag: "wx" });
    writeFileSync(knownHostsFile, ending(config.knownHosts), { mode: 0o600, flag: "wx" });
    await use({ host: config.host, port: config.port, user: config.user, keyFile, knownHostsFile });
  };
  return run().finally(() => {
    rmSync(directory, { recursive: true, force: true });
  });
}

const listed = (reasons: readonly string[]): string =>
  reasons.map((reason) => `  - ${reason}`).join("\n");

/** The steps are made only once a live run is known to be allowed, so a refusal comes first. */
async function runSteps(makeSteps: () => Step[], dryRun: boolean): Promise<void> {
  const config = readDeployConfig(environment);
  const refusals = liveRefusals(config);
  if (!dryRun && refusals.length > 0) {
    throw new Error(`A live run on ${config.environment} is refused:\n${listed(refusals)}`);
  }
  const steps = makeSteps();
  if (dryRun) {
    const target = {
      host: config.host,
      port: config.port,
      user: config.user,
      keyFile: "",
      knownHostsFile: "",
    };
    for (const step of steps) {
      log(`${describe(step, config)}: a dry run. Nothing connects; a live run would send:`);
      await perform(step, config, new DryRunTransport(target, log, localManifest), false);
    }
    log(
      refusals.length === 0
        ? "A live run would go ahead with these settings."
        : `A live run would be refused now:\n${listed(refusals)}`,
    );
    return;
  }
  await withKey(config, async (target) => {
    for (const step of steps) {
      log(`${describe(step, config)}: live.`);
      await perform(step, config, new SshTransport(target), true);
    }
  });
}

function describe(step: Step, config: DeployConfig): string {
  return step.kind === "deploy"
    ? `Deploy of the ${step.target} release ${step.id} to ${config.environment}`
    : `Rollback of the ${step.target} on ${config.environment}`;
}

/** A deploy of the tree, which must be the one the build job checked. */
function deployStep(target: Target, directory: string, dryRun: boolean, id: string): Step {
  const digest = manifestDigest(localManifest(directory));
  const name = target === "site" ? "EXPECTED_SITE_DIGEST" : "EXPECTED_BACKEND_DIGEST";
  const expected = environment[name] ?? "";
  if (!dryRun && expected === "")
    throw new Error(`${name} is not set: a live deploy takes only a tree the build job checked`);
  if (expected !== "" && expected !== digest) {
    throw new Error(
      `${directory} is not the tree the build job checked (digest ${digest}, expected ${expected})`,
    );
  }
  log(`${directory}: digest ${digest}`);
  return { kind: "deploy", target, directory, id };
}

async function plan(): Promise<void> {
  environment.DEPLOY_ENVIRONMENT ??= "staging";
  const id = releaseId(commit(), new Date());
  const trees = {
    site: [join(ROOT, "apps/site/www"), 'pnpm --filter "@identgineer/site..." build'],
    backend: [
      join(ROOT, "cms/generated/deploy/backend"),
      "node scripts/deploy/run.ts package-backend <built app> cms/generated/deploy/backend",
    ],
  } as const;
  for (const target of ["site", "backend"] as const) {
    const [directory, hint] = trees[target];
    if (existsSync(directory))
      await runSteps(() => [deployStep(target, directory, true, id)], true);
    else log(`No ${target} release at ${directory} to plan a deploy of: ${hint} first.`);
    log("");
    await runSteps(() => [{ kind: "rollback", target, to: undefined }], true);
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
      const targets = targetsOf(first);
      const folder = resolve(second);
      await runSteps(() => {
        const id = releaseId(commit(), new Date());
        return targets.map((target) => deployStep(target, join(folder, target), dryRun, id));
      }, dryRun);
      return;
    }
    case "rollback": {
      if (first === undefined) throw new Error(USAGE);
      const targets = targetsOf(first);
      const to = second === undefined || second === "" ? undefined : checkedReleaseId(second);
      if (to !== undefined && targets.length > 1)
        throw new Error("a release id names the release of one target: roll back site or backend");
      await runSteps(() => targets.map((target) => ({ kind: "rollback", target, to })), dryRun);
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
      if (first !== undefined) throw new Error(USAGE);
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
