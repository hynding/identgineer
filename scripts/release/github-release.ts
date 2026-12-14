import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECKSUM_FILE, verifyChecksums } from "./checksums.ts";
import type { CommandRunner } from "./publish.ts";
import type { ReleaseSettings } from "./settings.ts";
import { readPackedManifest } from "./tarball.ts";

export interface GithubReleaseOptions {
  readonly directory: string;
  readonly dryRun: boolean;
  readonly expectedSums: string;
  readonly ref: string | undefined;
  /** The commit the run built (GITHUB_SHA). */
  readonly sha: string | undefined;
  /** The workflow run's number (GITHUB_RUN_NUMBER), which names the release and its tag. */
  readonly runNumber: string | undefined;
  /** The repository, as owner/name (GITHUB_REPOSITORY). */
  readonly repository: string | undefined;
  readonly settings: ReleaseSettings;
  readonly run: CommandRunner;
  readonly log: (line: string) => void;
}

/**
 * Creates the GitHub release of a run that published: tagged at the commit it built, with the files
 * the pack job listed. Only a real publish from the default branch with no placeholder left gets one.
 */
export function githubRelease(options: GithubReleaseOptions): void {
  if (options.dryRun) throw new Error("a dry run creates no GitHub release");
  if (options.settings.placeholders.length > 0) {
    throw new Error(
      `no GitHub release while a placeholder remains: ${options.settings.placeholders.join(", ")}`,
    );
  }
  const branch = `refs/heads/${options.settings.defaultBranch}`;
  if (options.ref !== branch) throw new Error(`a GitHub release is made only from ${branch}`);
  if (options.sha === undefined || !/^[0-9a-f]{40}$/.test(options.sha)) {
    throw new Error("GITHUB_SHA is not a full commit");
  }
  if (options.runNumber === undefined || !/^[1-9][0-9]*$/.test(options.runNumber)) {
    throw new Error("GITHUB_RUN_NUMBER is not a run number");
  }
  if (options.repository === undefined || !/^[\w.-]+\/[\w.-]+$/.test(options.repository)) {
    throw new Error("GITHUB_REPOSITORY is not an owner/name repository");
  }
  const files = verifyChecksums(options.directory, options.expectedSums);
  const released = files
    .filter((file) => file.endsWith(".tgz"))
    .map((file) => {
      const manifest = readPackedManifest(readFileSync(join(options.directory, file)));
      return `- ${manifest.name}@${manifest.version}`;
    });
  const tag = `release-${options.runNumber}`;
  const tagPath = `repos/${options.repository}/git/ref/tags/${tag}`;
  const commitOfTag = (): TagLookup => lookUpTag(options.run, tagPath);
  const before = commitOfTag();
  if (before.kind === "found") {
    throw new Error(
      `the tag ${tag} already exists, at ${before.commit ?? "an annotated tag"}; nothing was created`,
    );
  }
  if (before.kind === "unknown") {
    throw new Error(`could not tell whether the tag ${tag} exists; nothing was created`);
  }
  const args = [
    "release",
    "create",
    tag,
    "--target",
    options.sha,
    "--title",
    `Release ${options.runNumber}`,
    "--notes",
    `Published from this commit with npm provenance. Each tarball has a CycloneDX SBOM beside it, and SHA256SUMS lists them all.\n\n${released.join("\n")}`,
    ...[...files, CHECKSUM_FILE].map((file) => join(options.directory, file)),
  ];
  options.log(`gh release create ${tag}`);
  if (options.run("gh", args).status !== 0) throw new Error("gh release create failed");
  const after = commitOfTag();
  if (after.kind !== "found" || after.commit !== options.sha) {
    throw new Error(
      `the release ${tag} was created, but its tag does not point at the commit ${options.sha}: check it and delete the release and its tag`,
    );
  }
  options.log(`the tag ${tag} points at ${options.sha}`);
}

type TagLookup =
  | { readonly kind: "found"; readonly commit: string | undefined }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown" };

/**
 * Asks GitHub for a tag (`gh api repos/<owner>/<name>/git/ref/tags/<tag>`, an exact match). A
 * lightweight tag gives its commit; an annotated one is found but names no commit here.
 */
function lookUpTag(run: GithubReleaseOptions["run"], path: string): TagLookup {
  const answer = run("gh", ["api", path]);
  let body: unknown;
  try {
    body = JSON.parse(answer.stdout);
  } catch {
    return { kind: "unknown" };
  }
  const fields = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (answer.status !== 0)
    return fields.status === "404" ? { kind: "missing" } : { kind: "unknown" };
  const object = fields.object as { sha?: unknown; type?: unknown } | undefined;
  if (object === undefined) return { kind: "unknown" };
  return {
    kind: "found",
    commit: object.type === "commit" && typeof object.sha === "string" ? object.sha : undefined,
  };
}
