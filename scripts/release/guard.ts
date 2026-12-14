import type { ReleaseSettings } from "./settings.ts";
import type { PackedManifest } from "./tarball.ts";

/** npm's trusted publishing (OIDC) needs npm 11.5.1 or newer (docs.npmjs.com/trusted-publishers). */
export const TRUSTED_PUBLISHING_NPM = [11, 5, 1] as const;

export interface PublishContext {
  /** The git ref the workflow runs on (GITHUB_REF). */
  readonly ref: string | undefined;
  /** What `npm --version` printed. */
  readonly npmVersion: string;
  /**
   * What `npm config get` printed, run exactly as the publish runs npm, for `registry` and for
   * `<scope>:registry` (npm prints `undefined` for a key nothing sets). npm publishes a scoped
   * package to the scoped registry when one is set, whatever `--registry` says.
   */
  readonly npmRegistries: { readonly registry: string; readonly scoped: string };
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The package.json of every tarball that would be published. */
  readonly manifests: readonly Pick<
    PackedManifest,
    "name" | "version" | "private" | "publishConfig"
  >[];
}

/** npm reads any `npm_config_*` variable, in any case, as configuration. */
const REGISTRY_VARIABLE = /^npm_config_(?:@[^:]+:)?registry$/i;
const CREDENTIAL_VARIABLE = /^npm_config_.*(?:_auth|_authtoken|_password|username)$/i;
const NPM_SETTING_VARIABLE = /^npm_config_/i;
const PRE_RELEASE = /^\d+\.\d+\.\d+-/;

function isNpmCredential(name: string): boolean {
  const upper = name.toUpperCase();
  if (upper === "NODE_AUTH_TOKEN" || upper === "NPM_TOKEN") return true;
  return CREDENTIAL_VARIABLE.test(name);
}

function sameUrl(actual: string, expected: string): boolean {
  return (
    URL.canParse(actual) &&
    URL.canParse(expected) &&
    new URL(actual).href === new URL(expected).href
  );
}

function registryRefusals(context: PublishContext, settings: ReleaseSettings): string[] {
  const refusals: string[] = [];
  const { registry, scoped } = context.npmRegistries;
  if (!sameUrl(registry, settings.registry)) {
    refusals.push(`npm's registry is ${registry}, not ${settings.registry}`);
  }
  if (scoped !== "undefined" && !sameUrl(scoped, settings.registry)) {
    refusals.push(`npm's ${settings.scope}:registry is ${scoped}, not ${settings.registry}`);
  }
  return refusals;
}

function manifestRefusals(
  manifest: PublishContext["manifests"][number],
  settings: ReleaseSettings,
): string[] {
  const refusals: string[] = [];
  if (manifest.private === true) refusals.push(`${manifest.name} is private`);
  if (!manifest.name.startsWith(`${settings.scope}/`)) {
    refusals.push(`${manifest.name} is not in the scope ${settings.scope}`);
  }
  if (PRE_RELEASE.test(manifest.version)) {
    refusals.push(
      `${manifest.name}@${manifest.version} is a pre-release, and the release publishes no pre-release (it sets no dist-tag)`,
    );
  }
  if (manifest.publishConfig !== undefined) {
    refusals.push(
      `${manifest.name} has a publishConfig in its packed package.json: the release sets how it publishes`,
    );
  }
  return refusals;
}

/**
 * The release gives npm none of these variables, but one being set means the job is not set up as
 * the release expects, so a real publish stops rather than go on quietly.
 */
function environmentRefusals(environment: PublishContext["environment"]): string[] {
  const refusals: string[] = [];
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) continue;
    if (value !== "" && isNpmCredential(name)) {
      refusals.push(`${name} is set: publishing uses trusted publishing, not a token`);
    } else if (REGISTRY_VARIABLE.test(name)) {
      refusals.push(`${name} is set: the registry comes only from scripts/release/settings.ts`);
    } else if (NPM_SETTING_VARIABLE.test(name)) {
      refusals.push(`${name} is set: npm's configuration comes only from the release script`);
    }
  }
  return refusals;
}

function isOlderThan(version: string, minimum: readonly number[]): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())?.slice(1).map(Number);
  if (parts === undefined) return true;
  for (const [index, wanted] of minimum.entries()) {
    const actual = parts[index] ?? 0;
    if (actual !== wanted) return actual < wanted;
  }
  return false;
}

/**
 * Every reason a real publish must not happen now; empty when it may. A dry run reports them and
 * goes on; a real publish stops before npm is asked to publish anything.
 */
export function publishRefusals(context: PublishContext, settings: ReleaseSettings): string[] {
  const refusals: string[] = [];
  for (const placeholder of settings.placeholders) {
    refusals.push(`the ${placeholder} is a placeholder (scripts/release/settings.ts)`);
  }
  if (!URL.canParse(settings.registry) || new URL(settings.registry).protocol !== "https:") {
    refusals.push(`the registry ${settings.registry} is not an https URL`);
  }
  const branch = `refs/heads/${settings.defaultBranch}`;
  if (context.ref !== branch) refusals.push(`the ref ${String(context.ref)} is not ${branch}`);
  if (isOlderThan(context.npmVersion, TRUSTED_PUBLISHING_NPM)) {
    refusals.push(
      `npm ${context.npmVersion} is older than ${TRUSTED_PUBLISHING_NPM.join(".")}, which trusted publishing needs`,
    );
  }
  refusals.push(...environmentRefusals(context.environment));
  refusals.push(...registryRefusals(context, settings));
  if (context.manifests.length === 0) refusals.push("there is nothing to publish");
  for (const manifest of context.manifests) refusals.push(...manifestRefusals(manifest, settings));
  return refusals;
}
