import type { ReleaseSettings } from "./settings.ts";
import type { PackedManifest } from "./tarball.ts";

/** npm's trusted publishing (OIDC) needs npm 11.5.1 or newer (docs.npmjs.com/trusted-publishers). */
export const TRUSTED_PUBLISHING_NPM = [11, 5, 1] as const;

export interface PublishContext {
  /** The git ref the workflow runs on (GITHUB_REF). */
  readonly ref: string | undefined;
  /** What `npm --version` printed. */
  readonly npmVersion: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The package.json of every tarball that would be published. */
  readonly manifests: readonly Pick<PackedManifest, "name" | "version" | "private">[];
}

function isNpmCredential(name: string): boolean {
  const upper = name.toUpperCase();
  if (upper === "NODE_AUTH_TOKEN" || upper === "NPM_TOKEN") return true;
  return upper.startsWith("NPM_CONFIG_") && /_AUTH(TOKEN)?$/.test(upper);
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
  for (const [name, value] of Object.entries(context.environment)) {
    if (value !== undefined && value !== "" && isNpmCredential(name)) {
      refusals.push(`${name} is set: publishing uses trusted publishing, not a token`);
    }
  }
  if (context.manifests.length === 0) refusals.push("there is nothing to publish");
  for (const manifest of context.manifests) {
    if (manifest.private === true) refusals.push(`${manifest.name} is private`);
    if (!manifest.name.startsWith(`${settings.scope}/`)) {
      refusals.push(`${manifest.name} is not in the scope ${settings.scope}`);
    }
  }
  return refusals;
}
