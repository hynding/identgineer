// The deploy's steps, over the gate (docs/DEPLOY.md, "How a deploy works"). A release is uploaded
// into a new folder, checked file by file against the tree the build made, and sealed; only then
// is `current` switched to it, in one rename. A release that fails its health check is switched
// away from at once: current and previous are put back as they were and the run fails.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  responseHeaders,
  HEADERS_FILE,
  type HeadersFile,
} from "../../apps/site/scripts/security-headers.ts";
import type { HealthExpectation } from "./health.ts";
import { compareManifests, localManifest, type Manifest } from "./manifest.ts";
import type { ArtisanTask, GateRemote, ReleaseState } from "./remote.ts";
import { BACKEND_HEALTH_HEADERS, BACKEND_HEALTH_PATH } from "./settings.ts";
import { checkedReleaseId, type Target } from "./validate.ts";

export interface DeployContext {
  readonly remote: GateRemote;
  readonly log: (line: string) => void;
  /** Every problem of the answer, or none when the release serves as expected. */
  readonly health: (expectation: HealthExpectation) => Promise<string[]>;
  /** How many of the newest releases are kept besides current and previous. */
  readonly keepReleases: number;
}

/** A deploy or rollback that did not end as asked; the message says what serves now. */
export class DeployFailure extends Error {
  override readonly name = "DeployFailure";
}

/** The headers every page of the site carries, whatever its release (scripts/security-headers.ts). */
const PAGE_HEADERS = [
  "Content-Security-Policy",
  "Strict-Transport-Security",
  "X-Content-Type-Options",
];

const MIGRATIONS_NOT_UNDONE =
  ' The migrations it ran are not undone: the previous release now runs on the migrated database (docs/DEPLOY.md, "A failed migration").';

function siteExpectation(directory: string, manifest: Manifest, siteUrl: URL): HealthExpectation {
  const index = manifest.get("index.html");
  if (index === undefined)
    throw new DeployFailure(`${directory} has no index.html: build the site first`);
  if (!manifest.has(HEADERS_FILE)) {
    throw new DeployFailure(`${directory} has no ${HEADERS_FILE}: build the site first`);
  }
  const headers = JSON.parse(readFileSync(join(directory, HEADERS_FILE), "utf8")) as HeadersFile;
  return {
    url: siteUrl,
    status: 200,
    headers: responseHeaders(headers, "index.html"),
    bodySha256: index,
  };
}

function backendExpectation(backendUrl: URL): HealthExpectation {
  return {
    url: new URL(BACKEND_HEALTH_PATH, backendUrl),
    status: 204,
    headers: BACKEND_HEALTH_HEADERS,
  };
}

/** Uploads the release, checks it file by file and seals it; gives the state before it. */
async function uploadRelease(
  context: DeployContext,
  target: Target,
  id: string,
  directory: string,
  manifest: Manifest,
): Promise<ReleaseState> {
  const { remote, log } = context;
  await remote.init(target);
  const before = await remote.status(target);
  log(
    `The ${target} serves ${before.current ?? "nothing yet"}; uploading release ${id} (${String(manifest.size)} files).`,
  );
  await remote.prepare(target, id);
  await remote.upload(target, id, directory);
  const differences = compareManifests(manifest, await remote.checksums(target, id));
  if (differences.length > 0) {
    throw new DeployFailure(
      `release ${id} arrived different from the build, so it was not switched to: ${differences.slice(0, 20).join("; ")}`,
    );
  }
  await remote.seal(target, id);
  log(`Every file of ${id} matches the build; sealed.`);
  return before;
}

/** Checks the release just switched to; on failure switches back to what served before, and fails. */
async function checkOrSwitchBack(
  context: DeployContext,
  target: Target,
  id: string,
  before: ReleaseState,
  expectation: HealthExpectation,
  note = "",
): Promise<void> {
  const { remote, log } = context;
  log(`Checking ${expectation.url.href}.`);
  const problems = await context.health(expectation);
  if (problems.length === 0) {
    log(`The ${target} serves release ${id}.`);
    return;
  }
  if (before.current === undefined) {
    throw new DeployFailure(
      `${target} release ${id} failed its health check (${problems.join("; ")}), and no earlier release is there to switch back to: it is left in place.${note}`,
    );
  }
  await remote.revert(target, before.current, before.previous);
  log(`${target} release ${id} failed its health check: switched back to ${before.current}.`);
  throw new DeployFailure(
    `${target} release ${id} failed its health check (${problems.join("; ")}); switched back to ${before.current}, which serves again.${note}`,
  );
}

/** Removes every release but the newest sealed ones kept, current and previous. */
async function prune(context: DeployContext, target: Target): Promise<void> {
  const state = await context.remote.status(target);
  const newest = state.releases
    .filter(({ sealed }) => sealed)
    .map(({ id }) => id)
    .sort()
    .reverse()
    .slice(0, context.keepReleases);
  const kept = new Set([...newest, state.current, state.previous]);
  for (const { id } of state.releases) {
    if (kept.has(id)) continue;
    context.log(`Removing old ${target} release ${id}.`);
    await context.remote.remove(target, id);
  }
}

export async function deploySite(
  context: DeployContext,
  release: { readonly id: string; readonly directory: string; readonly siteUrl: URL },
): Promise<void> {
  const id = checkedReleaseId(release.id);
  const manifest = localManifest(release.directory);
  const expectation = siteExpectation(release.directory, manifest, release.siteUrl);
  const before = await uploadRelease(context, "site", id, release.directory, manifest);
  await context.remote.switchTo("site", id);
  await checkOrSwitchBack(context, "site", id, before, expectation);
  await prune(context, "site");
}

async function artisanStep(
  context: DeployContext,
  id: string,
  task: ArtisanTask,
  failure: string,
): Promise<void> {
  context.log(`Running ${task} in ${id}.`);
  const status = await context.remote.artisan(id, task);
  if (status !== 0) throw new DeployFailure(`${failure} (Artisan exited ${String(status)})`);
}

export async function deployBackend(
  context: DeployContext,
  release: { readonly id: string; readonly directory: string; readonly backendUrl: URL },
): Promise<void> {
  const { remote, log } = context;
  const id = checkedReleaseId(release.id);
  const manifest = localManifest(release.directory);
  remote.onOutput = log;
  const before = await uploadRelease(context, "backend", id, release.directory, manifest);
  await remote.linkShared(id);
  await artisanStep(
    context,
    id,
    "deployment-check",
    "production refuses the backend's settings (the deployment check failed: see above, and docs/GOING-LIVE.md); nothing was switched",
  );
  await artisanStep(
    context,
    id,
    "optimize",
    "caching the configuration, routes and views failed; nothing was switched",
  );
  await artisanStep(
    context,
    id,
    "storage-link",
    "linking public/storage failed; nothing was switched",
  );
  const pending = (await remote.artisan(id, "migrations-pending")) !== 0;
  let down = false;
  let migrated = false;
  try {
    if (pending) {
      log("Migrations are pending (or the migration table is not there yet).");
      await artisanStep(
        context,
        id,
        "down",
        "maintenance mode could not be turned on; nothing was switched",
      );
      down = true;
      await artisanStep(
        context,
        id,
        "backup-database",
        "the database backup failed, so no migration ran and nothing was switched",
      );
      log(`Running migrate in ${id}.`);
      const status = await remote.artisan(id, "migrate");
      if (status !== 0) {
        throw new DeployFailure(
          `a migration failed (Artisan exited ${String(status)}). Nothing was switched and the previous release serves, but the database may be partly migrated: restore the backup storage/app/backups/database-${id}.* before deploying again (docs/DEPLOY.md, "A failed migration").`,
        );
      }
      migrated = true;
    }
    await remote.switchTo("backend", id);
  } finally {
    if (down) {
      const status = await remote.artisan(id, "up");
      if (status !== 0)
        log(
          `MAINTENANCE MODE IS STILL ON: php artisan up exited ${String(status)}; run it by hand (docs/DEPLOY.md).`,
        );
    }
  }
  await checkOrSwitchBack(
    context,
    "backend",
    id,
    before,
    backendExpectation(release.backendUrl),
    migrated ? MIGRATIONS_NOT_UNDONE : "",
  );
  await prune(context, "backend");
}

/** Switches current to previous, or to the release named, and checks it serves. */
export async function rollback(
  context: DeployContext,
  request: {
    readonly target: Target;
    readonly to?: string | undefined;
    readonly siteUrl: URL;
    readonly backendUrl: URL;
  },
): Promise<void> {
  const { remote, log } = context;
  const { target } = request;
  const named = request.to === undefined ? undefined : checkedReleaseId(request.to);
  const state = await remote.status(target);
  const destination = named ?? state.previous;
  if (destination === undefined) {
    throw new DeployFailure(`the ${target} has no previous release to roll back to`);
  }
  if (destination === state.current) throw new DeployFailure(`${destination} is already current`);
  if (!state.releases.some(({ id, sealed }) => id === destination && sealed)) {
    throw new DeployFailure(`${destination} is not a sealed release of the ${target}`);
  }
  let expectation: HealthExpectation;
  if (target === "site") {
    const index = (await remote.checksums("site", destination)).files.get("index.html");
    expectation = {
      url: request.siteUrl,
      status: 200,
      headers: {},
      present: PAGE_HEADERS,
      ...(index === undefined ? {} : { bodySha256: index }),
    };
  } else {
    expectation = backendExpectation(request.backendUrl);
    log('A rollback switches the code only: no migration is undone (docs/DEPLOY.md, "Rollback").');
  }
  log(`Rolling the ${target} back from ${state.current ?? "nothing"} to ${destination}.`);
  await remote.switchTo(target, destination);
  log(`Checking ${expectation.url.href}.`);
  const problems = await context.health(expectation);
  if (problems.length > 0) {
    throw new DeployFailure(
      `ROLLBACK FAILED: the ${target} rolled back to ${destination}, which fails its health check too (${problems.join("; ")}). Nothing more was changed; current is ${destination} and previous ${state.current ?? "none"}. See docs/DEPLOY.md, "When a rollback fails".`,
    );
  }
  log(`The ${target} serves release ${destination}.`);
}
