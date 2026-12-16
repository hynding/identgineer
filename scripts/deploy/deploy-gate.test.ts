import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// The gate is the deploy key's forced command on the server (docs/DEPLOY.md). sshd runs it with the
// client's command in SSH_ORIGINAL_COMMAND; here it runs the same way, under the system's sh.
const GATE = fileURLToPath(new URL("./remote/deploy-gate.sh", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "deploy-gate-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const A = "20261201T000000Z-aaaaaaa";
const B = "20261202T000000Z-bbbbbbb";
const C = "20261203T000000Z-ccccccc";

// Hosts run a forced command with the account's shell: dash and bash here, where they are installed.
const SHELLS = ["dash", "bash"].filter((name) => spawnSync(name, ["-c", "exit 0"]).status === 0);
let shell = "sh";
let root = "";
let php = "";
let phpLog = "";
let runs = 0;

beforeEach(() => {
  const base = join(scratch, String((runs += 1)));
  root = join(base, "root");
  mkdirSync(root, { recursive: true });
  phpLog = join(base, "php.log");
  php = join(base, "php");
  // Records where it ran and what it was asked, and exits as FAKE_PHP_EXIT says.
  writeFileSync(
    php,
    `#!/bin/sh\nprintf '%s|%s\\n' "$PWD" "$*" >> '${phpLog}'\nexit "\${FAKE_PHP_EXIT:-0}"\n`,
  );
  chmodSync(php, 0o755);
});

function gate(command: string, environment: Record<string, string> = {}) {
  const result = spawnSync(shell, [GATE, root, php], {
    env: { PATH: process.env.PATH ?? "", SSH_ORIGINAL_COMMAND: command, ...environment },
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function ok(command: string, environment: Record<string, string> = {}): string {
  const result = gate(command, environment);
  expect(result.status, `${command}: ${result.stderr}`).toBe(0);
  return result.stdout;
}

/** A release uploaded and sealed, as a deploy leaves one before switching. */
function sealed(target: string, id: string, files: Record<string, string> = { "index.html": id }) {
  ok(`init ${target}`);
  ok(`prepare ${target} ${id}`);
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, target, "releases", id, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, content);
  }
  ok(`seal ${target} ${id}`);
}

const pointsAt = (target: string, link: string): string => readlinkSync(join(root, target, link));

describe.each(SHELLS)("the deploy gate, under %s", (name) => {
  beforeEach(() => {
    shell = name;
  });

  it.each([
    "",
    "   ",
    "status 'site'",
    'status "site"',
    "status site;id",
    "status $(id)",
    "status `id`",
    "status site|id",
    "status site&&id",
    "status ${HOME}",
    "status site\\",
    "status *",
    "status ~",
  ])("refuses %j before reading it, as no token may hold a character a shell reads", (command) => {
    const result = gate(command);
    expect(result.status).toBe(64);
    expect(result.stderr).toMatch(
      command.trim() === ""
        ? /deploy-gate: no command was given/
        : /deploy-gate: a command may hold only letters, digits and \._,=\/-/,
    );
  });

  it.each([
    "sh -c id",
    "bash",
    "cat /etc/passwd",
    "scp -t .",
    "status",
    "status both",
    "status site extra",
    `prepare site ../${A}`,
    `prepare site ${A}/..`,
    "prepare site 20261201T000000Z-AAAAAAA",
    "prepare site current",
    `switch site ${A} ${B}`,
    `link-shared ${A} site`,
  ])("refuses %j: only its own operations, on release ids it can read", (command) => {
    ok("init site");
    const result = gate(command);
    expect(result.status).toBe(64);
  });

  it("refuses a root that is not an absolute folder", () => {
    const result = spawnSync(shell, [GATE, "relative"], {
      env: { PATH: process.env.PATH ?? "", SSH_ORIGINAL_COMMAND: "status site" },
      encoding: "utf8",
    });
    expect(result.status).toBe(64);
  });

  it("makes each target's folders, and the backend's shared ones", () => {
    ok("init site");
    ok("init backend");
    for (const folder of ["site/releases", "site/sealed", "backend/releases", "backend/sealed"]) {
      expect(lstatSync(join(root, folder)).isDirectory(), folder).toBe(true);
    }
    for (const folder of [
      "storage/app/public",
      "storage/framework/cache/data",
      "storage/framework/sessions",
      "storage/framework/views",
      "storage/logs",
      "public/uploads",
    ]) {
      expect(lstatSync(join(root, "backend/shared", folder)).isDirectory(), folder).toBe(true);
    }
    expect(existsSync(join(root, "site/shared"))).toBe(false);
  });

  it("reports nothing for a target never deployed, then each release, sealed or not, and the links", () => {
    ok("init site");
    expect(ok("status site")).toBe("");
    sealed("site", A);
    ok(`prepare site ${B}`);
    expect(ok("status site")).toBe(`release ${A} sealed\nrelease ${B} unsealed\n`);
    ok(`switch site ${A}`);
    expect(ok("status site")).toBe(`current ${A}\nrelease ${A} sealed\nrelease ${B} unsealed\n`);
  });

  it("switches current to a sealed release through a relative link, and records the one before as previous", () => {
    sealed("site", A);
    sealed("site", B);
    expect(ok(`switch site ${A}`)).toBe(`current ${A}\n`);
    expect(pointsAt("site", "current")).toBe(`releases/${A}`);
    expect(existsSync(join(root, "site/previous"))).toBe(false);
    ok(`switch site ${B}`);
    expect(pointsAt("site", "current")).toBe(`releases/${B}`);
    expect(pointsAt("site", "previous")).toBe(`releases/${A}`);
    expect(readFileSync(join(root, "site/current/index.html"), "utf8")).toBe(B);
    // Nothing is left behind from the rename.
    expect(spawnSync("ls", ["-A", join(root, "site")], { encoding: "utf8" }).stdout).toBe(
      "current\nprevious\nreleases\nsealed\n",
    );
  });

  it("switches nothing when the release is already current", () => {
    sealed("site", A);
    sealed("site", B);
    ok(`switch site ${A}`);
    ok(`switch site ${B}`);
    ok(`switch site ${B}`);
    expect(pointsAt("site", "previous")).toBe(`releases/${A}`);
  });

  it("never switches to a release that is not sealed: an upload that stopped part way cannot serve", () => {
    sealed("site", A);
    ok(`switch site ${A}`);
    ok(`prepare site ${B}`);
    expect(gate(`switch site ${B}`).status).toBe(64);
    expect(gate(`switch site ${C}`).status).toBe(64);
    expect(pointsAt("site", "current")).toBe(`releases/${A}`);
  });

  it("puts current and previous back as they were with revert", () => {
    sealed("site", A);
    sealed("site", B);
    sealed("site", C);
    ok(`switch site ${A}`);
    ok(`switch site ${B}`);
    ok(`switch site ${C}`);
    ok(`revert site ${B} ${A}`);
    expect(pointsAt("site", "current")).toBe(`releases/${B}`);
    expect(pointsAt("site", "previous")).toBe(`releases/${A}`);
    ok(`revert site ${B}`);
    expect(existsSync(join(root, "site/previous"))).toBe(false);
  });

  it("never prepares over, or removes, the current or the previous release", () => {
    sealed("site", A);
    sealed("site", B);
    sealed("site", C);
    ok(`switch site ${A}`);
    ok(`switch site ${B}`);
    for (const id of [A, B]) {
      expect(gate(`prepare site ${id}`).status).toBe(64);
      expect(gate(`remove site ${id}`).status).toBe(64);
      expect(existsSync(join(root, "site/releases", id, "index.html"))).toBe(true);
    }
    ok(`remove site ${C}`);
    expect(existsSync(join(root, "site/releases", C))).toBe(false);
    expect(existsSync(join(root, "site/sealed", C))).toBe(false);
  });

  it("unseals a release prepared again, so it must be checked again before it can serve", () => {
    sealed("site", A);
    ok(`prepare site ${A}`);
    expect(ok("status site")).toBe(`release ${A} unsealed\n`);
  });

  it("lists every file of a release with sha256sum, and every link", () => {
    sealed("site", A, { "index.html": "home", ".htaccess": "rules", "build/a.js": "code" });
    symlinkSync("index.html", join(root, "site/releases", A, "link.html"));
    const lines = ok(`checksums site ${A}`).split("\n").filter(Boolean).sort();
    const sha = (text: string): string =>
      spawnSync("sha256sum", { input: text, encoding: "utf8" }).stdout.slice(0, 64);
    expect(lines).toEqual(
      [
        `${sha("rules")}  ./.htaccess`,
        `${sha("code")}  ./build/a.js`,
        `${sha("home")}  ./index.html`,
        "link ./link.html",
      ].sort(),
    );
  });

  it("links the backend's shared settings, storage and uploads into a sealed release", () => {
    ok("init backend");
    writeFileSync(join(root, "backend/shared/.env"), "APP_ENV=production\n");
    sealed("backend", A, { artisan: "", "public/index.php": "", "storage/stale": "x" });
    ok(`link-shared ${A}`);
    const release = join(root, "backend/releases", A);
    for (const path of [".env", "storage", "public/uploads"]) {
      expect(readlinkSync(join(release, path))).toBe(join(root, "backend/shared", path));
    }
    expect(readFileSync(join(release, ".env"), "utf8")).toBe("APP_ENV=production\n");
  });

  it("refuses to link the shared paths while backend/shared/.env is missing", () => {
    sealed("backend", A, { artisan: "" });
    const result = gate(`link-shared ${A}`);
    expect(result.status).toBe(64);
    expect(result.stderr).toMatch(/\.env/);
  });

  it.each([
    ["deployment-check", "artisan identgineer:deployment-check --no-interaction"],
    ["migrations-pending", "artisan migrate:status --pending=2 --no-interaction"],
    ["backup-database", `artisan identgineer:backup-database ${A} --no-interaction`],
    ["down", "artisan down --retry=60 --no-interaction"],
    ["migrate", "artisan migrate --force --no-interaction"],
    ["optimize", "artisan optimize --no-interaction"],
    ["storage-link", "artisan storage:link --no-interaction"],
    ["up", "artisan up --no-interaction"],
  ])("runs %s as the one Artisan command it names, in the release", (task, expected) => {
    sealed("backend", A, { artisan: "" });
    ok(`artisan ${A} ${task}`);
    expect(readFileSync(phpLog, "utf8")).toBe(`${join(root, "backend/releases", A)}|${expected}\n`);
  });

  it("answers with Artisan's own exit status", () => {
    sealed("backend", A, { artisan: "" });
    expect(gate(`artisan ${A} migrations-pending`, { FAKE_PHP_EXIT: "2" }).status).toBe(2);
  });

  it.each(["tinker", "migrate-fresh", "db-wipe", "down,up", "migrate:fresh"])(
    "runs no Artisan task but the deploy's own, even in a sealed release: not %j",
    (task) => {
      sealed("backend", A);
      expect(gate(`artisan ${A} ${task}`).status).toBe(64);
      expect(existsSync(phpLog)).toBe(false);
    },
  );

  it("runs Artisan only in a sealed backend release", () => {
    ok("init backend");
    ok(`prepare backend ${A}`);
    expect(gate(`artisan ${A} migrate`).status).toBe(64);
    expect(existsSync(phpLog)).toBe(false);
  });

  it.each([
    `rsync --server -tre.iLsfxCIvu . site/releases/${A}/`,
    `rsync --server -tre.iLsfxCIvu . backend/releases/${A}/`,
  ])("lets %j upload only into a prepared release", (command) => {
    const target = command.includes("site/") ? "site" : "backend";
    ok(`init ${target}`);
    // Not prepared yet.
    expect(gate(command).status).toBe(64);
  });

  it.each([
    `rsync --server --sender -tre.iLsfxCIvu . site/releases/${A}/`,
    `rsync --server -tre.iLsfxCIvu . site/releases/${A}/../../`,
    `rsync --server -tre.iLsfxCIvu . site/current/`,
    `rsync --server -tre.iLsfxCIvu . site/${A}/`,
    `rsync --server -tre.iLsfxCIvu . site/releases/${A}`,
    `rsync --server -tre.iLsfxCIvu . backend/shared/`,
    `rsync --server -tre.iLsfxCIvu . /etc/`,
    `rsync --server -tre.iLsfxCIvu --log-file=/tmp/x . site/releases/${A}/`,
    `rsync --server -tre.iLsfxCIvu --backup-dir=/tmp . site/releases/${A}/`,
    `rsync --server -t,re . site/releases/${A}/`,
    `rsync -tre.iLsfxCIvu . site/releases/${A}/`,
  ])("refuses %j: no download, no other folder and no other option", (command) => {
    ok("init site");
    ok(`prepare site ${A}`);
    expect(gate(command).status).toBe(64);
  });

  it("refuses an upload into a sealed release", () => {
    sealed("site", A);
    expect(gate(`rsync --server -tre.iLsfxCIvu . site/releases/${A}/`).status).toBe(64);
  });
});
