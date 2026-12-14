import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { SHIPPED_PACKAGE_DIRECTORIES } from "../tarball-gate/packages.ts";
import { CHECKSUM_FILE, digestOf, writeChecksums } from "./checksums.ts";
import { fixtureManifest, writeFixtureTarball } from "./fixture-tarball.ts";
import { dryRunFrom, publishRelease, type CommandRunner } from "./publish.ts";
import { RELEASE_SETTINGS, type ReleaseSettings } from "./settings.ts";

const CLI = fileURLToPath(new URL("run.ts", import.meta.url));
const TIMEOUT = 30_000;
const LIVE: ReleaseSettings = {
  scope: "@example",
  registry: "https://registry.npmjs.org/",
  defaultBranch: "main",
  placeholders: [],
};

const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), "identgineer-publish-"));
  scratch.push(directory);
  return directory;
}

/** A release folder as the pack job leaves it: one tarball for each shipped package, and the list. */
function releaseFolder(
  scope: string,
  extra: Readonly<Record<string, unknown>> = { private: true },
): { directory: string; sums: string; tarballs: string[] } {
  const directory = temporary();
  const tarballs = SHIPPED_PACKAGE_DIRECTORIES.map((name) => {
    const file = join(directory, `${scope.slice(1)}-${name}-1.2.3.tgz`);
    writeFixtureTarball(file, { "package.json": fixtureManifest(`${scope}/${name}`, extra) });
    return file;
  });
  writeFileSync(join(directory, `${scope.slice(1)}-tokens-1.2.3.cdx.json`), "{}");
  writeChecksums(directory);
  return { directory, sums: digestOf(join(directory, CHECKSUM_FILE)), tarballs };
}

function recorder(npmVersion = "11.21.3", failOn?: string) {
  const calls: string[][] = [];
  const run: CommandRunner = (command, args) => {
    calls.push([command, ...args]);
    if (args[0] === "--version") return { status: 0, stdout: `${npmVersion}\n` };
    if (failOn !== undefined && args.some((arg) => arg.includes(failOn))) {
      return { status: 1, stdout: "" };
    }
    return { status: 0, stdout: "" };
  };
  const publishes = (): string[][] => calls.filter((call) => call[1] === "publish");
  return { run, calls, publishes };
}

const quiet = (): void => undefined;

describe("the dry-run setting", () => {
  it("is a dry run unless it says false, exactly", () => {
    expect(dryRunFrom(undefined)).toBe(true);
    expect(dryRunFrom("")).toBe(true);
    expect(dryRunFrom("true")).toBe(true);
    expect(dryRunFrom("false")).toBe(false);
  });

  it.each(["False", "0", "no", "yes", "false "])("refuses %j rather than guess", (value) => {
    expect(() => dryRunFrom(value)).toThrow(/DRY_RUN/);
  });
});

describe("publishing the packed tarballs", () => {
  it("in a dry run, runs npm publish --dry-run of every packed tarball, in build order, and says what a real one would refuse", () => {
    const { directory, sums, tarballs } = releaseFolder(RELEASE_SETTINGS.scope);
    const { run, publishes } = recorder();
    const result = publishRelease({
      directory,
      dryRun: true,
      expectedSums: sums,
      ref: "refs/pull/7/merge",
      environment: {},
      settings: RELEASE_SETTINGS,
      run,
      log: quiet,
    });
    expect(publishes()).toEqual(
      tarballs.map((tarball) => [
        "npm",
        "publish",
        tarball,
        "--provenance",
        "--access",
        "public",
        "--registry",
        RELEASE_SETTINGS.registry,
        "--dry-run",
        "--offline",
      ]),
    );
    expect(result.refusals.join("\n")).toMatch(/private/);
    expect(result.refusals.join("\n")).toMatch(/placeholder/);
  });

  it("refuses a real publish while a placeholder or a private flag remains, before npm publishes anything", () => {
    const { directory, sums } = releaseFolder(RELEASE_SETTINGS.scope);
    const { run, publishes } = recorder();
    expect(() =>
      publishRelease({
        directory,
        dryRun: false,
        expectedSums: sums,
        ref: "refs/heads/main",
        environment: {},
        settings: RELEASE_SETTINGS,
        run,
        log: quiet,
      }),
    ).toThrow(/refused[\s\S]*placeholder[\s\S]*private/);
    expect(publishes()).toEqual([]);
  });

  it("publishes, once the settings are live and nothing is private, each packed tarball with provenance and no dry run", () => {
    const { directory, sums, tarballs } = releaseFolder(LIVE.scope, {});
    const { run, publishes } = recorder();
    publishRelease({
      directory,
      dryRun: false,
      expectedSums: sums,
      ref: "refs/heads/main",
      environment: {},
      settings: LIVE,
      run,
      log: quiet,
    });
    expect(publishes()).toEqual(
      tarballs.map((tarball) => [
        "npm",
        "publish",
        tarball,
        "--provenance",
        "--access",
        "public",
        "--registry",
        LIVE.registry,
      ]),
    );
  });

  it("stops at the first tarball npm fails to publish", () => {
    const { directory, sums } = releaseFolder(LIVE.scope, {});
    const second = SHIPPED_PACKAGE_DIRECTORIES[1];
    const { run, publishes } = recorder("11.21.3", `-${second}-`);
    expect(() =>
      publishRelease({
        directory,
        dryRun: false,
        expectedSums: sums,
        ref: "refs/heads/main",
        environment: {},
        settings: LIVE,
        run,
        log: quiet,
      }),
    ).toThrow(new RegExp(second));
    expect(publishes()).toHaveLength(2);
  });

  it("publishes nothing when a tarball is not the one the pack job listed", () => {
    const { directory, sums, tarballs } = releaseFolder(LIVE.scope, {});
    writeFixtureTarball(tarballs[0] ?? "", { "package.json": fixtureManifest("@example/evil") });
    const { run, calls } = recorder();
    expect(() =>
      publishRelease({
        directory,
        dryRun: true,
        expectedSums: sums,
        ref: "refs/heads/main",
        environment: {},
        settings: LIVE,
        run,
        log: quiet,
      }),
    ).toThrow(/does not match/);
    expect(calls).toEqual([]);
  });

  it("publishes nothing unless there is exactly one tarball for each shipped package", () => {
    const { directory, tarballs } = releaseFolder(LIVE.scope, {});
    rmSync(tarballs[0] ?? "");
    writeFixtureTarball(join(directory, "example-extra-1.2.3.tgz"), {
      "package.json": fixtureManifest("@example/extra"),
    });
    writeChecksums(directory);
    const { run, calls } = recorder();
    expect(() =>
      publishRelease({
        directory,
        dryRun: true,
        expectedSums: digestOf(join(directory, CHECKSUM_FILE)),
        ref: "refs/heads/main",
        environment: {},
        settings: LIVE,
        run,
        log: quiet,
      }),
    ).toThrow(/@example\/extra[\s\S]*@example\/tokens|@example\/tokens[\s\S]*@example\/extra/);
    expect(calls).toEqual([]);
  });

  it("refuses a tarball whose file name is not its package's name and version", () => {
    const { directory, tarballs } = releaseFolder(LIVE.scope, {});
    writeFixtureTarball(tarballs[0] ?? "", {
      "package.json": JSON.stringify({
        name: `@example/${SHIPPED_PACKAGE_DIRECTORIES[0]}`,
        version: "9.9.9",
      }),
    });
    writeChecksums(directory);
    const { run, calls } = recorder();
    expect(() =>
      publishRelease({
        directory,
        dryRun: true,
        expectedSums: digestOf(join(directory, CHECKSUM_FILE)),
        ref: "refs/heads/main",
        environment: {},
        settings: LIVE,
        run,
        log: quiet,
      }),
    ).toThrow(/9\.9\.9/);
    expect(calls).toEqual([]);
  });
});

// The script as the workflow runs it: `node scripts/release/run.ts publish <folder>`, with npm a stub
// that records what it was asked to do.
describe("node scripts/release/run.ts publish", () => {
  function runCli(environment: Readonly<Record<string, string>>) {
    const { directory, sums } = releaseFolder(RELEASE_SETTINGS.scope);
    const bin = join(temporary(), "bin");
    mkdirSync(bin);
    const record = join(bin, "..", "npm-calls");
    writeFileSync(
      join(bin, "npm"),
      '#!/bin/bash\nif [ "$1" = --version ]; then echo 11.21.3; exit 0; fi\nprintf \'%s \' "$@" >> "$RECORD"\necho >> "$RECORD"\n',
    );
    chmodSync(join(bin, "npm"), 0o755);
    const run = spawnSync(process.execPath, [CLI, "publish", directory], {
      encoding: "utf8",
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        RECORD: record,
        EXPECTED_SUMS: sums,
        GITHUB_REF: "refs/heads/main",
        ...environment,
      },
    });
    const calls = existsSync(record)
      ? readFileSync(record, "utf8").split("\n").filter(Boolean)
      : [];
    return { run, calls };
  }

  it(
    "is a dry run when DRY_RUN is not set, and publishes every tarball with --dry-run",
    () => {
      const { run, calls } = runCli({});
      expect(run.status, run.stderr).toBe(0);
      expect(calls).toHaveLength(SHIPPED_PACKAGE_DIRECTORIES.length);
      for (const call of calls) expect(call).toMatch(/^publish \S+\.tgz .*--dry-run --offline $/);
      expect(run.stdout + run.stderr).toMatch(/a real publish would be refused/i);
    },
    TIMEOUT,
  );

  it(
    "with DRY_RUN=false, refuses while the placeholders remain and runs no npm publish",
    () => {
      const { run, calls } = runCli({ DRY_RUN: "false" });
      expect(run.status).not.toBe(0);
      expect(run.stderr).toMatch(/placeholder/);
      expect(calls).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "refuses a DRY_RUN it does not understand, and a missing expected digest",
    () => {
      expect(runCli({ DRY_RUN: "maybe" }).run.status).not.toBe(0);
      const missing = runCli({ EXPECTED_SUMS: "" });
      expect(missing.run.status).not.toBe(0);
      expect(missing.calls).toEqual([]);
    },
    TIMEOUT,
  );
});
