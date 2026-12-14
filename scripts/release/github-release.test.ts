import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SHIPPED_PACKAGE_DIRECTORIES } from "../tarball-gate/packages.ts";
import { CHECKSUM_FILE, digestOf, writeChecksums } from "./checksums.ts";
import { fixtureManifest, writeFixtureTarball } from "./fixture-tarball.ts";
import { githubRelease, type GithubReleaseOptions } from "./github-release.ts";
import type { CommandRunner } from "./publish.ts";
import { RELEASE_SETTINGS, type ReleaseSettings } from "./settings.ts";

const LIVE: ReleaseSettings = {
  scope: "@example",
  registry: "https://registry.npmjs.org/",
  defaultBranch: "main",
  placeholders: [],
};
const SHA = "0123456789abcdef0123456789abcdef01234567";

const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function options(overrides: Partial<GithubReleaseOptions> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "identgineer-github-release-"));
  scratch.push(directory);
  for (const name of SHIPPED_PACKAGE_DIRECTORIES) {
    writeFixtureTarball(join(directory, `example-${name}-1.2.3.tgz`), {
      "package.json": fixtureManifest(`@example/${name}`),
    });
  }
  writeChecksums(directory);
  const calls: string[][] = [];
  const run: CommandRunner = (command, args) => {
    calls.push([command, ...args]);
    return { status: 0, stdout: "" };
  };
  const all: GithubReleaseOptions = {
    directory,
    dryRun: false,
    expectedSums: digestOf(join(directory, CHECKSUM_FILE)),
    ref: "refs/heads/main",
    sha: SHA,
    runNumber: "42",
    settings: LIVE,
    run,
    log: () => undefined,
    ...overrides,
  };
  return { all, calls, directory };
}

describe("the GitHub release of a published run", () => {
  it("is created at the commit the run built, with every tarball, SBOM and the checksums attached", () => {
    const { all, calls, directory } = options();
    githubRelease(all);
    expect(calls).toHaveLength(1);
    const [command, ...args] = calls[0] ?? [];
    expect(command).toBe("gh");
    expect(args.slice(0, 7)).toEqual([
      "release",
      "create",
      "release-42",
      "--target",
      SHA,
      "--title",
      "Release 42",
    ]);
    expect(args[7]).toBe("--notes");
    for (const name of SHIPPED_PACKAGE_DIRECTORIES) {
      expect(args[8]).toContain(`@example/${name}@1.2.3`);
    }
    const files = args.slice(9);
    expect(files).toContain(join(directory, CHECKSUM_FILE));
    expect(files).toHaveLength(SHIPPED_PACKAGE_DIRECTORIES.length + 1);
  });

  it("is never created by a dry run", () => {
    const { all, calls } = options({ dryRun: true });
    expect(() => {
      githubRelease(all);
    }).toThrow(/dry run/);
    expect(calls).toEqual([]);
  });

  it("is not created while a placeholder remains, or from another ref", () => {
    const placeholder = options({ settings: RELEASE_SETTINGS });
    expect(() => {
      githubRelease(placeholder.all);
    }).toThrow(/placeholder/);
    expect(placeholder.calls).toEqual([]);
    const branch = options({ ref: "refs/heads/feature" });
    expect(() => {
      githubRelease(branch.all);
    }).toThrow(/refs\/heads\/main/);
    expect(branch.calls).toEqual([]);
  });

  it("is not created when the files are not the ones the pack job listed", () => {
    const { all, calls } = options({ expectedSums: "f".repeat(64) });
    expect(() => {
      githubRelease(all);
    }).toThrow(/SHA256SUMS/);
    expect(calls).toEqual([]);
  });

  it.each([
    { sha: "main" },
    { sha: `${SHA}; rm -rf /` },
    { runNumber: "42 --draft" },
    { runNumber: "" },
  ])("refuses a commit or run number that is not one (%j)", (override) => {
    const { all, calls } = options(override);
    expect(() => {
      githubRelease(all);
    }).toThrow(/commit|run number/);
    expect(calls).toEqual([]);
  });
});
