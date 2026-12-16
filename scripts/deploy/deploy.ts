// The deploy's steps, over the gate (docs/DEPLOY.md, "How a deploy works"). A release is uploaded
// into a new folder, checked file by file against the tree the build made, and sealed; only then
// is `current` switched to it, in one rename. Its health check proves the new release answers (the
// site's release-id.txt, the backend's Identgineer-Release header); a release that fails it is
// switched away from at once: current and previous are put back as they were and the run fails.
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
import {
  BACKEND_HEALTH_ATTEMPTS,
  BACKEND_HEALTH_HEADERS,
  BACKEND_HEALTH_PATH,
  RELEASE_HEADER,
  SITE_RELEASE_FILE,
} from "./settings.ts";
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

/** The release's id file, which the gate wrote as it sealed the release, as the site serves it. */
function siteReleaseExpectation(siteUrl: URL, id: string): HealthExpectation {
  return { url: new URL(SITE_RELEASE_FILE, siteUrl), status: 200, headers: {}, release: id };
}

function siteExpectations(
  directory: string,
  manifest: Manifest,
  siteUrl: URL,
  id: string,
): HealthExpectation[] {
  const index = manifest.get("index.html");
  if (index === undefined)
    throw new DeployFailure(`${directory} has no index.html: build the site first`);
  if (!manifest.has(HEADERS_FILE)) {
    throw new DeployFailure(`${directory} has no ${HEADERS_FILE}: build the site first`);
  }
  if (manifest.has(SITE_RELEASE_FILE)) {
    throw new DeployFailure(
      `${directory} has a ${SITE_RELEASE_FILE}, which is the gate's to write`,
    );
  }
  const headers = JSON.parse(readFileSync(join(directory, HEADERS_FILE), "utf8")) as HeadersFile;
  return [
    {
      url: siteUrl,
      status: 200,
      headers: responseHeaders(headers, "index.html"),
      bodySha256: index,
    },
    siteReleaseExpectation(siteUrl, id),
  ];
}

/** The health route, answered by the release's own code: it names the folder that answered. */
function backendExpectation(backendUrl: URL, id: string): HealthExpectation {
  return {
    url: new URL(BACKEND_HEALTH_PATH, backendUrl),
    status: 204,
    headers: { ...BACKEND_HEALTH_HEADERS, [RELEASE_HEADER]: id },
    attempts: BACKEND_HEALTH_ATTEMPTS,
  };
}

/** Every problem of the first expectation that is not met, in order, or none. */
async function healthProblems(
  context: DeployContext,
  expectations: readonly HealthExpectation[],
): Promise<string[]> {
  for (const expectation of expectations) {
    context.log(`Checking ${expectation.url.href}.`);
    const problems = await context.health(expectation);
    if (problems.length > 0) return problems;
  }
  return [];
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
  if (before.upload !== "rrsync") {
    throw new DeployFailure(
      `the gate on the server is given no rrsync=, so it takes no upload: nothing was prepared (docs/DEPLOY.md, "Install the gate and restrict the key")`,
    );
  }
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
  expectations: readonly HealthExpectation[],
  note = "",
): Promise<void> {
  const { remote, log } = context;
  const problems = await healthProblems(context, expectations);
  if (problems.length === 0) {
    log(`The ${target} serves release ${id}.`);
    return;
  }
  if (before.current === undefined) {
    // Nothing served before it: taking current away would leave the web server no folder to serve.
    throw new DeployFailure(
      `FIRST RELEASE FAILED: ${target} release ${id} failed its health check (${problems.join("; ")}); nothing served before it, so it is left in place: fix it and deploy again (docs/DEPLOY.md, "A failed health check").${note}`,
    );
  }
  try {
    await remote.revert(target, before.current, before.previous);
  } catch (error) {
    throw new DeployFailure(
      `REVERT FAILED: ${target} release ${id} failed its health check (${problems.join("; ")}), and switching back failed too (${error instanceof Error ? error.message : String(error)}). current is ${id}, which fails its health check, and previous ${before.current}: roll back now (the Deploy workflow, action rollback; docs/DEPLOY.md, "A failed health check").${note}`,
      { cause: error },
    );
  }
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
  const expectations = siteExpectations(release.directory, manifest, release.siteUrl, id);
  const before = await uploadRelease(context, "site", id, release.directory, manifest);
  await context.remote.switchTo("site", id);
  await checkOrSwitchBack(context, "site", id, before, expectations);
  await prune(context, "site");
}

/** Runs php artisan up in the release, which shares storage/framework/down with every other. */
async function endMaintenance(
  context: DeployContext,
  id: string,
  wentDown: boolean,
): Promise<void> {
  const status = await context.remote.artisan(id, "up");
  if (status === 0) return;
  context.log(
    `${wentDown ? "MAINTENANCE MODE IS STILL ON" : "MAINTENANCE MODE MAY STILL BE ON"}: php artisan up exited ${String(status)}; run it by hand (docs/DEPLOY.md).`,
  );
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
  const pendingStatus = await remote.artisan(id, "migrations-pending");
  if (pendingStatus !== 0 && pendingStatus !== 2) {
    throw new DeployFailure(
      `could not tell whether migrations are pending (Artisan exited ${String(pendingStatus)}: see above); nothing was switched`,
    );
  }
  const pending = pendingStatus === 2;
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
    // Whatever this run did: an earlier run stopped after its migrations may have left it on.
    await endMaintenance(context, id, down);
  }
  await checkOrSwitchBack(
    context,
    "backend",
    id,
    before,
    [backendExpectation(release.backendUrl, id)],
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
  let expectations: HealthExpectation[];
  if (target === "site") {
    const index = (await remote.checksums("site", destination)).files.get("index.html");
    expectations = [
      {
        url: request.siteUrl,
        status: 200,
        headers: {},
        present: PAGE_HEADERS,
        ...(index === undefined ? {} : { bodySha256: index }),
      },
      siteReleaseExpectation(request.siteUrl, destination),
    ];
  } else {
    expectations = [backendExpectation(request.backendUrl, destination)];
    log('A rollback switches the code only: no migration is undone (docs/DEPLOY.md, "Rollback").');
  }
  log(`Rolling the ${target} back from ${state.current ?? "nothing"} to ${destination}.`);
  await remote.switchTo(target, destination);
  // The one run that recovers: it ends a maintenance mode a stopped deploy left on.
  if (target === "backend") await endMaintenance(context, destination, false);
  const problems = await healthProblems(context, expectations);
  if (problems.length > 0) {
    throw new DeployFailure(
      `ROLLBACK FAILED: the ${target} rolled back to ${destination}, which fails its health check too (${problems.join("; ")}). Nothing more was changed; current is ${destination} and previous ${state.current ?? "none"}. See docs/DEPLOY.md, "When a rollback fails".`,
    );
  }
  log(`The ${target} serves release ${destination}.`);
}
