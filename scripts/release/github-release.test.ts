import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SHIPPED_PACKAGE_DIRECTORIES } from "../tarball-gate/packages.ts";
import { CHECKSUM_FILE, digestOf, writeChecksums } from "./checksums.ts";
import { capturesOutput } from "./command.ts";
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
const OTHER = "89abcdef0123456789abcdef0123456789abcdef";
const REPOSITORY = "example/project";
const TAG_API = `repos/${REPOSITORY}/git/ref/tags/release-42`;
const NOT_FOUND = JSON.stringify({ message: "Not Found", status: "404" });

/** GitHub's answer for a tag: a lightweight tag at `sha`, as `gh api` prints it. */
function tagAt(sha: string): string {
  return JSON.stringify({ ref: "refs/tags/release-42", object: { sha, type: "commit" } });
}

interface StubGh {
  /** What asking for the tag before the release answers. */
  readonly before?: { status: number; stdout: string };
  /** What asking for the tag after the release answers. */
  readonly after?: { status: number; stdout: string };
}

const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function options(overrides: Partial<GithubReleaseOptions> = {}, stub: StubGh = {}) {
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
    if (args[0] !== "api") return { status: 0, stdout: "" };
    const created = calls.some((call) => call[1] === "release");
    if (created) return stub.after ?? { status: 0, stdout: tagAt(SHA) };
    return stub.before ?? { status: 1, stdout: NOT_FOUND };
  };
  const all: GithubReleaseOptions = {
    directory,
    dryRun: false,
    expectedSums: digestOf(join(directory, CHECKSUM_FILE)),
    ref: "refs/heads/main",
    sha: SHA,
    runNumber: "42",
    repository: REPOSITORY,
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
    expect(calls).toHaveLength(3);
    const [command, ...args] = calls[1] ?? [];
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
    { repository: "example" },
    { repository: "example/project/../other" },
    { repository: undefined },
  ])("refuses a commit, run number or repository that is not one (%j)", (override) => {
    const { all, calls } = options(override);
    expect(() => {
      githubRelease(all);
    }).toThrow(/commit|run number|repository/);
    expect(calls).toEqual([]);
  });
});

// gh release create uses a tag that already exists, whatever --target says, so a tag made beforehand
// would carry the release to another commit.
describe("the release's tag", () => {
  it("is asked for before anything is created, and the release goes ahead only when it does not exist", () => {
    const { all, calls } = options();
    githubRelease(all);
    expect(calls[0]).toEqual(["gh", "api", TAG_API]);
    expect(calls[1]?.slice(0, 3)).toEqual(["gh", "release", "create"]);
  });

  it("refuses, creating nothing, when the tag already exists", () => {
    const { all, calls } = options({}, { before: { status: 0, stdout: tagAt(OTHER) } });
    expect(() => {
      githubRelease(all);
    }).toThrow(`the tag release-42 already exists, at ${OTHER}; nothing was created`);
    expect(calls).toEqual([["gh", "api", TAG_API]]);
  });

  it.each([
    { status: 1, stdout: JSON.stringify({ message: "Bad credentials", status: "401" }) },
    { status: 1, stdout: "" },
    { status: 0, stdout: "not json" },
  ])("refuses, creating nothing, when GitHub cannot say whether the tag exists (%j)", (before) => {
    const { all, calls } = options({}, { before });
    expect(() => {
      githubRelease(all);
    }).toThrow(/could not tell whether the tag release-42 exists|already exists/);
    expect(calls).toEqual([["gh", "api", TAG_API]]);
  });

  it("is checked after the release is created, and must point at the commit the run built", () => {
    const { all, calls } = options();
    githubRelease(all);
    expect(calls[2]).toEqual(["gh", "api", TAG_API]);
  });

  it.each([
    { status: 0, stdout: tagAt(OTHER) },
    { status: 0, stdout: JSON.stringify({ object: { sha: SHA, type: "tag" } }) },
    { status: 1, stdout: NOT_FOUND },
  ])("fails loudly when the created tag is not at the run's commit (%j)", (after) => {
    const { all } = options({}, { after });
    expect(() => {
      githubRelease(all);
    }).toThrow(
      `the release release-42 was created, but its tag does not point at the commit ${SHA}: check it and delete the release and its tag`,
    );
  });
});

// The workflow's runner reads back what gh and npm answer, and leaves what they print while they
// publish or create a release to the log.
describe("what the release script reads back from a command", () => {
  it.each([
    ["gh", ["api", TAG_API], true],
    ["gh", ["release", "create", "release-42"], false],
    ["npm", ["view", "@example/a@1.0.0", "dist.integrity"], true],
    ["npm", ["config", "get", "registry"], true],
    ["npm", ["--version"], true],
    ["npm", ["publish", "a.tgz"], false],
  ] as const)("%s %j: %s", (command, args, captured) => {
    expect(capturesOutput(command, args)).toBe(captured);
  });
});
