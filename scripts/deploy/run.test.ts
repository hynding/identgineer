import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { localManifest, manifestDigest } from "./manifest.ts";
import { listenOnTestPort } from "./test-server.ts";

// The deploy as the workflow runs it: `node scripts/deploy/run.ts …`, with its settings in the
// environment and an `ssh` on PATH that records every call and runs the gate over a local folder,
// as sshd would run the key's forced command.
const RUN = fileURLToPath(new URL("./run.ts", import.meta.url));
const GATE = fileURLToPath(new URL("./remote/deploy-gate.sh", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "deploy-run-"));
const bin = join(scratch, "bin");
const root = join(scratch, "server");
const runnerTemp = join(scratch, "runner");
const sshLog = join(scratch, "ssh.log");
const sshEnvLog = join(scratch, "ssh-env.log");
const RRSYNC = spawnSync("sh", ["-c", "command -v rrsync"], { encoding: "utf8" }).stdout.trim();
const FAKE_KEY = "fake-key-for-tests";
const COMMIT = "0123abcdef0123abcdef0123abcdef0123abcdef";
const A = "20261201T000000Z-aaaaaaa";
const B = "20261202T000000Z-bbbbbbb";

let server: Server;
let siteUrl = "";

beforeAll(async () => {
  mkdirSync(bin);
  // Records each call, whether the key was there with only its owner able to read it, then acts
  // as sshd with the forced command.
  writeFileSync(
    join(bin, "ssh"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${sshLog}'`,
      'key=""',
      "while [ $# -gt 0 ]; do",
      "  case $1 in",
      "    -i) key=$2; shift 2 ;;",
      "    -F|-o|-p|-l) shift 2 ;;",
      "    -T) shift ;;",
      "    --) shift; break ;;",
      "    *) break ;;",
      "  esac",
      "done",
      `if [ "$(stat -c %a "$key")" = 600 ] && [ "$(cat "$key")" = '${FAKE_KEY}' ]; then echo key-ok >> '${sshLog}'; fi`,
      "shift",
      `env >> '${sshEnvLog}'`,
      `SSH_ORIGINAL_COMMAND="$*" exec sh '${GATE}' '${root}' 'php=/usr/bin/php' 'rrsync=${RRSYNC}'`,
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "ssh"), 0o755);
  server = createServer((request, response) => {
    const file = request.url === "/release-id.txt" ? "release-id.txt" : "index.html";
    const page = join(root, "site/current", file);
    if (!existsSync(page)) {
      response.writeHead(500).end();
      return;
    }
    response.writeHead(200, {
      "Content-Security-Policy": "default-src 'self'",
      "Strict-Transport-Security": "max-age=63072000",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(readFileSync(page));
  });
  siteUrl = `http://127.0.0.1:${String(await listenOnTestPort(server, 3))}/`;
});

afterAll(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(runnerTemp, { recursive: true, force: true });
  rmSync(sshLog, { force: true });
  rmSync(sshEnvLog, { force: true });
  mkdirSync(runnerTemp);
  // Two releases of the site, the second serving.
  for (const id of [A, B]) {
    mkdirSync(join(root, "site/releases", id), { recursive: true });
    mkdirSync(join(root, "site/sealed"), { recursive: true });
    writeFileSync(join(root, "site/releases", id, "index.html"), `<p>${id}</p>`);
    writeFileSync(join(root, "site/releases", id, "release-id.txt"), `${id}\n`);
    writeFileSync(join(root, "site/sealed", id), "");
  }
  symlinkSync(`releases/${A}`, join(root, "site/previous"));
  symlinkSync(`releases/${B}`, join(root, "site/current"));
});

const LIVE = {
  DEPLOY_ENVIRONMENT: "staging",
  DEPLOY_HOST: "deploy.example.org",
  DEPLOY_USER: "deploy",
  DEPLOY_KNOWN_HOSTS: "deploy.example.org ssh-ed25519 AAAAfake",
  DEPLOY_SSH_KEY: FAKE_KEY,
  DEPLOY_BACKEND_URL: "https://cms.example.org/",
};

function run(
  args: string[],
  environment: Record<string, string>,
): Promise<{ status: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUN, ...args], {
      env: {
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        HOME: scratch,
        RUNNER_TEMP: runnerTemp,
        DEPLOY_COMMIT: COMMIT,
        ...environment,
      },
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("close", (status) => {
      resolve({ status, output });
    });
  });
}

const sshCalls = (): string[] =>
  existsSync(sshLog) ? readFileSync(sshLog, "utf8").split("\n").filter(Boolean) : [];

/** A releases folder as the deploy job downloads it: the built site in site/, the backend in backend/. */
function builtSite(): string {
  const folder = mkdtempSync(join(scratch, "release-"));
  for (const target of ["site", "backend"]) {
    const directory = join(folder, target);
    mkdirSync(directory);
    writeFileSync(join(directory, "index.html"), `<p>${target}</p>`);
    writeFileSync(
      join(directory, "_headers.json"),
      JSON.stringify({ headers: {}, assets: {}, files: {} }),
    );
  }
  return folder;
}

describe("run.ts", () => {
  it("is a dry run by default: it prints the plan and every reason a live run is refused, and connects nothing", async () => {
    const { status, output } = await run(["deploy", "site", builtSite()], {
      DEPLOY_ENVIRONMENT: "production",
      DEPLOY_SSH_KEY: FAKE_KEY,
    });
    expect(status, output).toBe(0);
    expect(output).toMatch(/dry run/i);
    expect(output).toMatch(/^ {2}ssh .* status site$/m);
    expect(output).toMatch(
      /^ {2}rsync .* REPLACE_ME_DEPLOY_HOST:site\/releases\/\d{8}T\d{6}Z-0123abc\/$/m,
    );
    expect(output).toMatch(/^ {2}ssh .* switch site \d{8}T\d{6}Z-0123abc$/m);
    expect(output).toContain("DEPLOY_HOST is still a placeholder (REPLACE_ME_DEPLOY_HOST)");
    expect(output).not.toContain(FAKE_KEY);
    expect(sshCalls()).toEqual([]);
  });

  it("prints the plan of a backend deploy and of a rollback too", async () => {
    const backend = builtSite();
    const deploy = await run(["deploy", "backend", backend], { DEPLOY_ENVIRONMENT: "staging" });
    expect(deploy.status, deploy.output).toBe(0);
    for (const step of [
      "link-shared",
      "deployment-check",
      "backup-database",
      "migrate",
      "switch backend",
    ]) {
      expect(deploy.output).toContain(step);
    }
    const back = await run(["rollback", "site"], { DEPLOY_ENVIRONMENT: "staging" });
    expect(back.status, back.output).toBe(0);
    expect(back.output).toMatch(/status site/);
    expect(sshCalls()).toEqual([]);
  });

  it("deploys the backend before the site when both are asked for, from one run", async () => {
    const { status, output } = await run(["deploy", "both", builtSite()], {
      DEPLOY_ENVIRONMENT: "staging",
    });
    expect(status, output).toBe(0);
    expect(output.indexOf("switch backend")).toBeGreaterThan(0);
    expect(output.indexOf("switch backend")).toBeLessThan(output.indexOf("switch site"));
  });

  it("refuses a release id for a rollback of both, as an id names one target's release", async () => {
    const { status, output } = await run(["rollback", "both", A], {
      DEPLOY_ENVIRONMENT: "staging",
    });
    expect(status).toBe(1);
    expect(output).toMatch(/one target/);
  });

  it("refuses a live run while any placeholder remains, before anything connects (criterion 6)", async () => {
    const { status, output } = await run(["deploy", "site", builtSite()], {
      ...LIVE,
      DEPLOY_HOST: "",
      DRY_RUN: "false",
      EXPECTED_SITE_DIGEST: "0".repeat(64),
    });
    expect(status).toBe(1);
    expect(output).toContain("DEPLOY_HOST is still a placeholder");
    expect(output).toMatch(/refused/);
    expect(sshCalls()).toEqual([]);
    expect(existsSync(join(runnerTemp, "deploy-ssh"))).toBe(false);
  });

  it("refuses a live deploy of a tree that is not the one the build job checked", async () => {
    const { status, output } = await run(["deploy", "site", builtSite()], {
      ...LIVE,
      DEPLOY_SITE_URL: siteUrl,
      DRY_RUN: "false",
      EXPECTED_SITE_DIGEST: "0".repeat(64),
    });
    expect(status).toBe(1);
    expect(output).toMatch(/not the tree the build job/);
    expect(sshCalls()).toEqual([]);
  });

  it("refuses a live deploy without the build job's digest to check the tree against", async () => {
    const { status, output } = await run(["deploy", "site", builtSite()], {
      ...LIVE,
      DEPLOY_SITE_URL: siteUrl,
      DRY_RUN: "false",
    });
    expect(status).toBe(1);
    expect(output).toMatch(/EXPECTED_SITE_DIGEST is not set/);
    expect(sshCalls()).toEqual([]);
  });

  it("hands ssh only PATH, HOME and the locale: neither the key nor any other setting", async () => {
    const { status, output } = await run(["rollback", "site"], {
      ...LIVE,
      DEPLOY_SITE_URL: siteUrl,
      DRY_RUN: "false",
      LANG: "C.UTF-8",
      CANARY_SETTING: "must-not-reach-ssh",
    });
    expect(status, output).toBe(0);
    const names = readFileSync(sshEnvLog, "utf8")
      .split("\n")
      .map((line) => line.split("=")[0] ?? "")
      .filter((name) => !["", "PWD", "SHLVL", "_", "OLDPWD"].includes(name));
    expect([...new Set(names)].sort()).toEqual(["HOME", "LANG", "PATH"]);
  });

  it.each(["$(touch pwned)", "../../x", "-rf", "a b", "current"])(
    "refuses the release id %j before anything connects (criterion 7)",
    async (id) => {
      const { status, output } = await run(["rollback", "site", id], {
        ...LIVE,
        DEPLOY_SITE_URL: siteUrl,
        DRY_RUN: "false",
      });
      expect(status).toBe(1);
      expect(output).toMatch(/release id/);
      expect(sshCalls()).toEqual([]);
    },
  );

  it("rolls back in one live run with the key written for the run alone, then removed (criterion 3)", async () => {
    const { status, output } = await run(["rollback", "site"], {
      ...LIVE,
      DEPLOY_SITE_URL: siteUrl,
      DRY_RUN: "false",
    });
    expect(status, output).toBe(0);
    expect(readlinkSync(join(root, "site/current"))).toBe(`releases/${A}`);
    expect(await (await fetch(siteUrl)).text()).toBe(`<p>${A}</p>`);
    expect(sshCalls()).toContain("key-ok");
    expect(sshCalls().find((call) => call.startsWith("-F"))).toContain(
      `-i ${runnerTemp}/deploy-ssh/key`,
    );
    expect(existsSync(join(runnerTemp, "deploy-ssh"))).toBe(false);
    expect(output).not.toContain(FAKE_KEY);
  });

  it("prints the digest of a tree, which the build job passes to the deploy job", async () => {
    const directory = join(builtSite(), "site");
    const { status, output } = await run(["digest", directory], {});
    expect(status, output).toBe(0);
    expect(output.trim()).toBe(manifestDigest(localManifest(directory)));
  });

  it("refuses an unknown command", async () => {
    const { status, output } = await run(["destroy", "site"], LIVE);
    expect(status).toBe(1);
    expect(output).toMatch(/usage/);
  });
});
