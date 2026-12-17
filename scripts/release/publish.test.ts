import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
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
import { fixtureManifest, stubNpm, writeFixtureTarball } from "./fixture-tarball.ts";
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

/** The integrity npm records for a tarball: sha512- and the base64 SHA-512 of its bytes. */
function integrityOf(path: string): string {
  return `sha512-${createHash("sha512").update(readFileSync(path)).digest("base64")}`;
}

interface StubNpm {
  readonly npmVersion?: string;
  /** Fails the publish of any tarball whose path holds this. */
  readonly failOn?: string;
  /** What `npm config get <key>` prints, by key; `undefined` for anything not listed. */
  readonly config?: Readonly<Record<string, string>>;
  /** What the registry holds: the integrity of each `name@version` already published. */
  readonly published?: Readonly<Record<string, string>>;
  /** The error code `npm view` reports for a version it does not find, E404 unless given. */
  readonly viewError?: string;
}

interface Call {
  readonly args: string[];
  readonly cwd: string | undefined;
  /** The environment npm was given. */
  readonly env: Readonly<Record<string, string>> | undefined;
  /** What the folder npm ran in held when npm ran: file name and contents. */
  readonly folder: Readonly<Record<string, string>>;
}

const CONFIG_FLAGS = 4;

/** npm as the release runs it, recording each call and the folder it ran in. */
function recorder(stub: StubNpm = {}) {
  const calls: Call[] = [];
  const run: CommandRunner = (command, args, options) => {
    expect(command).toBe("npm");
    const cwd = options?.cwd;
    const folder: Record<string, string> = {};
    if (cwd !== undefined) {
      for (const file of readdirSync(cwd)) folder[file] = readFileSync(join(cwd, file), "utf8");
    }
    calls.push({ args: [...args], cwd, env: options?.env, folder });
    const [verb, ...rest] = args.slice(0, -CONFIG_FLAGS);
    if (verb === "--version") return { status: 0, stdout: `${stub.npmVersion ?? "11.21.3"}\n` };
    if (verb === "config") {
      const key = rest[1] ?? "";
      const userconfig = /^registry=(.*)$/m.exec(folder["user.npmrc"] ?? "")?.[1];
      const fallback = key === "registry" ? userconfig : undefined;
      return { status: 0, stdout: `${stub.config?.[key] ?? fallback ?? "undefined"}\n` };
    }
    if (verb === "view") {
      const integrity = stub.published?.[rest[0] ?? ""];
      if (integrity !== undefined) return { status: 0, stdout: `${JSON.stringify(integrity)}\n` };
      const code = stub.viewError ?? "E404";
      return { status: 1, stdout: JSON.stringify({ error: { code, summary: "not found" } }) };
    }
    if (stub.failOn !== undefined && args.some((arg) => arg.includes(stub.failOn ?? ""))) {
      // As npm does: its debug log, in the cache under its home.
      const logs = join(options?.env?.HOME ?? "", ".npm", "_logs");
      mkdirSync(logs, { recursive: true });
      writeFileSync(
        join(logs, "2026-12-17T10_00_00_000Z-debug-0.log"),
        "0 verbose why it failed\n",
      );
      return { status: 1, stdout: "" };
    }
    return { status: 0, stdout: "" };
  };
  const withoutConfig = (call: Call): string[] => call.args.slice(0, -CONFIG_FLAGS);
  const publishes = (): string[][] =>
    calls.filter((call) => call.args[0] === "publish").map(withoutConfig);
  const views = (): string[][] =>
    calls.filter((call) => call.args[0] === "view").map(withoutConfig);
  return { run, calls, publishes, views };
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
    const { run, publishes } = recorder({ failOn: `-${second}-` });
    const logged: string[] = [];
    expect(() =>
      publishRelease({
        directory,
        dryRun: false,
        expectedSums: sums,
        ref: "refs/heads/main",
        environment: {},
        settings: LIVE,
        run,
        log: (line) => logged.push(line),
      }),
    ).toThrow(new RegExp(second));
    expect(publishes()).toHaveLength(2);
    // npm's debug log is in its home, which is removed: the job's log keeps it.
    expect(logged.join("\n")).toContain(
      "npm's debug log, 2026-12-17T10_00_00_000Z-debug-0.log:\n0 verbose why it failed",
    );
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

  it("publishes nothing when the release holds two tarballs of one package", () => {
    const { directory } = releaseFolder(LIVE.scope, {});
    const name = `@example/${SHIPPED_PACKAGE_DIRECTORIES[0]}`;
    writeFixtureTarball(join(directory, `${name.slice(1).replace("/", "-")}-1.2.4.tgz`), {
      "package.json": JSON.stringify({ name, version: "1.2.4" }),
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
    ).toThrow(new RegExp(`missing none; unexpected ${name}$`));
    expect(calls).toEqual([]);
  });

  it("runs every npm command in an empty folder of its own, with a user configuration naming only the registry and an empty global one, and removes it after", () => {
    const { directory, sums } = releaseFolder(LIVE.scope, {});
    const { run, calls } = recorder();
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
    expect(calls.length).toBeGreaterThan(SHIPPED_PACKAGE_DIRECTORIES.length * 2);
    const cwd = calls[0]?.cwd ?? "";
    expect(cwd).not.toBe("");
    expect(cwd).not.toBe(process.cwd());
    for (const call of calls) {
      expect(call.cwd).toBe(cwd);
      expect(call.folder).toEqual({
        "package.json": "{}\n",
        "user.npmrc": `registry=${LIVE.registry}\n`,
        "global.npmrc": "",
      });
      expect(call.args.slice(-CONFIG_FLAGS)).toEqual([
        "--userconfig",
        join(cwd, "user.npmrc"),
        "--globalconfig",
        join(cwd, "global.npmrc"),
      ]);
    }
    expect(existsSync(cwd)).toBe(false);
  });

  it("gives npm only the environment it needs: PATH, a home of its own, and what GitHub's OIDC token and provenance need; no npm setting and no token", () => {
    const { directory, sums } = releaseFolder(LIVE.scope, {});
    const { run, calls } = recorder();
    const needed = {
      ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.invalid/",
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "oidc-request",
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_REF: "refs/heads/main",
      GITHUB_REPOSITORY: "example/project",
      GITHUB_REPOSITORY_ID: "1",
      GITHUB_REPOSITORY_OWNER_ID: "2",
      GITHUB_RUN_ATTEMPT: "1",
      GITHUB_RUN_ID: "3",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_SHA: "0123456789abcdef0123456789abcdef01234567",
      GITHUB_WORKFLOW_REF: "example/project/.github/workflows/release.yml@refs/heads/main",
      RUNNER_ENVIRONMENT: "github-hosted",
    };
    publishRelease({
      directory,
      dryRun: true,
      expectedSums: sums,
      ref: "refs/heads/main",
      environment: {
        ...needed,
        PATH: "/usr/bin:/bin",
        HOME: "/home/runner",
        npm_config_globalconfig: "/tmp/hostile",
        NPM_CONFIG_USERCONFIG: "/tmp/hostile",
        NODE_AUTH_TOKEN: "secret",
        NPM_TOKEN: "secret",
        NPM_ID_TOKEN: "secret",
        GITHUB_TOKEN: "secret",
        UNRELATED: "x",
      },
      settings: LIVE,
      run,
      log: quiet,
    });
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.env).toEqual({ ...needed, PATH: "/usr/bin:/bin", HOME: call.cwd });
    }
  });

  it("asks npm, run that way, which registry it would publish the scope to, and refuses a real publish when it is not the configured one", () => {
    const { directory, sums } = releaseFolder(LIVE.scope, {});
    const { run, calls, publishes } = recorder({
      config: { [`${LIVE.scope}:registry`]: "https://elsewhere.invalid/" },
    });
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
    ).toThrow(`npm's ${LIVE.scope}:registry is https://elsewhere.invalid/, not ${LIVE.registry}`);
    expect(calls.map((call) => call.args.slice(0, -CONFIG_FLAGS))).toContainEqual([
      "config",
      "get",
      "registry",
    ]);
    expect(publishes()).toEqual([]);
  });

  it("before a real publish, asks the registry for each version, without credentials, and skips a version already there with the same tarball", () => {
    const { directory, sums, tarballs } = releaseFolder(LIVE.scope, {});
    const first = `@example/${SHIPPED_PACKAGE_DIRECTORIES[0]}@1.2.3`;
    const { run, publishes, views } = recorder({
      published: { [first]: integrityOf(tarballs[0] ?? "") },
    });
    const lines: string[] = [];
    publishRelease({
      directory,
      dryRun: false,
      expectedSums: sums,
      ref: "refs/heads/main",
      environment: {},
      settings: LIVE,
      run,
      log: (line) => lines.push(line),
    });
    expect(views()).toEqual(
      SHIPPED_PACKAGE_DIRECTORIES.map((name) => [
        "view",
        `@example/${name}@1.2.3`,
        "dist.integrity",
        "--json",
        "--registry",
        LIVE.registry,
      ]),
    );
    expect(publishes().map((call) => call[1])).toEqual(tarballs.slice(1));
    expect(lines).toContain(
      `${first} is already on the registry with this tarball's integrity: skipped`,
    );
  });

  it("refuses the whole release, before publishing anything, when the registry holds a version with other bytes", () => {
    const { directory, sums } = releaseFolder(LIVE.scope, {});
    const last = `@example/${SHIPPED_PACKAGE_DIRECTORIES.at(-1) ?? ""}@1.2.3`;
    const { run, publishes } = recorder({ published: { [last]: "sha512-c29tZXRoaW5nIGVsc2U=" } });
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
    ).toThrow(`${last} is already on the registry with other contents`);
    expect(publishes()).toEqual([]);
  });

  it("refuses the release, publishing nothing, when the registry cannot say whether a version is there", () => {
    const { directory, sums } = releaseFolder(LIVE.scope, {});
    const { run, publishes } = recorder({ viewError: "ETIMEDOUT" });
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
    ).toThrow(/could not tell whether .* is on the registry: ETIMEDOUT/);
    expect(publishes()).toEqual([]);
  });

  it("does not ask the registry anything in a dry run", () => {
    const { directory, sums } = releaseFolder(LIVE.scope, {});
    const { run, views, publishes } = recorder();
    publishRelease({
      directory,
      dryRun: true,
      expectedSums: sums,
      ref: "refs/heads/main",
      environment: {},
      settings: LIVE,
      run,
      log: quiet,
    });
    expect(views()).toEqual([]);
    expect(publishes()).toHaveLength(SHIPPED_PACKAGE_DIRECTORIES.length);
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
    writeFileSync(join(bin, "npm"), stubNpm(record));
    chmodSync(join(bin, "npm"), 0o755);
    const run = spawnSync(process.execPath, [CLI, "publish", directory], {
      encoding: "utf8",
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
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
      for (const call of calls) {
        expect(call).toMatch(
          /^publish \S+\.tgz .*--dry-run --offline --userconfig \S+ --globalconfig \S+ $/,
        );
      }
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
    "runs the real npm in a folder of its own, so no .npmrc around it or in the home folder chooses the registry",
    () => {
      const { directory, sums } = releaseFolder(RELEASE_SETTINGS.scope);
      const hostile = temporary();
      const npmrc = `${RELEASE_SETTINGS.scope}:registry=https://elsewhere.invalid/\nregistry=https://elsewhere.invalid/\n`;
      writeFileSync(join(hostile, ".npmrc"), npmrc);
      writeFileSync(join(hostile, "package.json"), "{}\n");
      const run = spawnSync(process.execPath, [CLI, "publish", directory], {
        cwd: hostile,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "",
          HOME: hostile,
          EXPECTED_SUMS: sums,
          GITHUB_REF: "refs/heads/main",
        },
      });
      const output = run.stdout + run.stderr;
      expect(run.status, output).toBe(0);
      expect(output).toMatch(/a real publish would be refused/i);
      expect(output).not.toContain("elsewhere.invalid");
    },
    TIMEOUT * 4,
  );

  it(
    "keeps npm_config_globalconfig from the real npm, and names it among the refusals",
    () => {
      const { directory, sums } = releaseFolder(RELEASE_SETTINGS.scope);
      const hostile = temporary();
      const globalconfig = join(hostile, "hostile-npmrc");
      writeFileSync(
        globalconfig,
        `registry=https://elsewhere.invalid/\n${RELEASE_SETTINGS.scope}:registry=https://elsewhere.invalid/\n//registry.invalid/:_authToken=hostile-token\n`,
      );
      const run = spawnSync(process.execPath, [CLI, "publish", directory], {
        cwd: hostile,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "",
          HOME: hostile,
          npm_config_globalconfig: globalconfig,
          EXPECTED_SUMS: sums,
          GITHUB_REF: "refs/heads/main",
        },
      });
      const output = run.stdout + run.stderr;
      expect(run.status, output).toBe(0);
      expect(output).toContain(
        "npm_config_globalconfig is set: npm's configuration comes only from the release script",
      );
      expect(output).not.toContain("elsewhere.invalid");
      expect(output).not.toContain("hostile-token");
      expect(output).toContain(`Publishing to ${RELEASE_SETTINGS.registry}`);
    },
    TIMEOUT * 4,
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
