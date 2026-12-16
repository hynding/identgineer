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
// rsync's own restricted receiver, which the gate hands every upload to (docs/DEPLOY.md, step 3).
const RRSYNC = spawnSync("sh", ["-c", "command -v rrsync"], { encoding: "utf8" }).stdout.trim();
let shell = "sh";
let base = "";
let root = "";
let php = "";
let phpLog = "";
let outside = "";
/** The gate's arguments after the root, as the key's forced command gives them. */
let settings: string[] = [];
let runs = 0;

beforeEach(() => {
  base = join(scratch, String((runs += 1)));
  root = join(base, "root");
  mkdirSync(root, { recursive: true });
  // A folder of the account's outside the root, which no operation may reach.
  outside = join(base, "outside");
  mkdirSync(join(outside, "uploads"), { recursive: true });
  writeFileSync(join(outside, "uploads/keep.txt"), "keep");
  phpLog = join(base, "php.log");
  php = join(base, "php");
  // Records where it ran, under which umask and what it was asked, and exits as FAKE_PHP_EXIT says.
  writeFileSync(
    php,
    `#!/bin/sh\nprintf '%s|%s|%s\\n' "$PWD" "$(umask)" "$*" >> '${phpLog}'\nexit "\${FAKE_PHP_EXIT:-0}"\n`,
  );
  chmodSync(php, 0o755);
  settings = [`php=${php}`, `rrsync=${RRSYNC}`];
});

function gate(command: string, environment: Record<string, string> = {}) {
  const result = spawnSync(shell, [GATE, root, ...settings], {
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
    expect(ok("status site")).toBe("upload rrsync\n");
    sealed("site", A);
    ok(`prepare site ${B}`);
    expect(ok("status site")).toBe(`upload rrsync\nrelease ${A} sealed\nrelease ${B} unsealed\n`);
    ok(`switch site ${A}`);
    expect(ok("status site")).toBe(
      `upload rrsync\ncurrent ${A}\nrelease ${A} sealed\nrelease ${B} unsealed\n`,
    );
  });

  it("lists only release folders, and only links to a release", () => {
    sealed("site", A);
    mkdirSync(join(root, "site/releases/not-a-release"));
    mkdirSync(join(root, "site/releases/.partial"));
    symlinkSync("releases/not-a-release", join(root, "site/current"));
    symlinkSync(`elsewhere/${A}`, join(root, "site/previous"));
    expect(ok("status site")).toBe(`upload rrsync\nrelease ${A} sealed\n`);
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
    expect(ok("status site")).toBe(`upload rrsync\nrelease ${A} unsealed\n`);
    expect(existsSync(join(root, "site/releases", A, "release-id.txt"))).toBe(false);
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
        `${sha(`${A}\n`)}  ./release-id.txt`,
        "link ./link.html",
      ].sort(),
    );
  });

  it("names each site release in its release-id.txt as it seals it, and no backend release", () => {
    sealed("site", A);
    sealed("backend", A, { artisan: "" });
    expect(readFileSync(join(root, "site/releases", A, "release-id.txt"), "utf8")).toBe(`${A}\n`);
    expect(existsSync(join(root, "backend/releases", A, "release-id.txt"))).toBe(false);
  });

  it("refuses to seal a site release that brings its own release-id.txt", () => {
    ok("init site");
    ok(`prepare site ${A}`);
    writeFileSync(join(root, "site/releases", A, "release-id.txt"), B);
    expect(gate(`seal site ${A}`).status).toBe(64);
    expect(existsSync(join(root, "site/sealed", A))).toBe(false);
  });

  it.each([
    [
      "a link",
      (folder: string) => {
        symlinkSync(outside, join(folder, "public"));
      },
    ],
    [
      "a link to a file",
      (folder: string) => {
        symlinkSync("/etc/hostname", join(folder, "x.php"));
      },
    ],
    [
      "a link deep inside",
      (folder: string) => {
        mkdirSync(join(folder, "vendor/bin"), { recursive: true });
        symlinkSync("../x", join(folder, "vendor/bin/tool"));
      },
    ],
    ["a named pipe", (folder: string) => spawnSync("mkfifo", [join(folder, "pipe")])],
  ])("seals only files and folders: never a release holding %s", (_what, plant) => {
    ok("init backend");
    ok(`prepare backend ${A}`);
    writeFileSync(join(root, "backend/releases", A, "artisan"), "");
    plant(join(root, "backend/releases", A));
    const result = gate(`seal backend ${A}`);
    expect(result.status).toBe(64);
    expect(result.stderr).toMatch(/only files and folders/);
    expect(existsSync(join(root, "backend/sealed", A))).toBe(false);
  });

  it("seals no release folder that is itself a link, and says so", () => {
    ok("init site");
    mkdirSync(join(outside, "release"), { recursive: true });
    writeFileSync(join(outside, "release/index.html"), "");
    symlinkSync(join(outside, "release"), join(root, "site/releases", A));
    const result = gate(`seal site ${A}`);
    expect(result.status).toBe(64);
    expect(result.stderr).toBe(
      `deploy-gate: site release ${A} is a link: the gate does not act through it\n`,
    );
    expect(existsSync(join(root, "site/sealed", A))).toBe(false);
    expect(existsSync(join(outside, "release/release-id.txt"))).toBe(false);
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

  it("links the shared paths into a sealed release only", () => {
    ok("init backend");
    writeFileSync(join(root, "backend/shared/.env"), "APP_ENV=production\n");
    ok(`prepare backend ${A}`);
    mkdirSync(join(root, "backend/releases", A, "storage"));
    expect(gate(`link-shared ${A}`).status).toBe(64);
    expect(lstatSync(join(root, "backend/releases", A, "storage")).isDirectory()).toBe(true);
    expect(existsSync(join(root, "backend/releases", A, ".env"))).toBe(false);
  });

  it("never acts through a link in a release: a public/ that leads outside is left alone", () => {
    ok("init backend");
    writeFileSync(join(root, "backend/shared/.env"), "APP_ENV=production\n");
    sealed("backend", A, { artisan: "" });
    // As code the release ran could leave it, after the seal.
    symlinkSync(outside, join(root, "backend/releases", A, "public"));
    const result = gate(`link-shared ${A}`);
    expect(result.status).toBe(64);
    expect(result.stderr).toMatch(/public is a link/);
    expect(readFileSync(join(outside, "uploads/keep.txt"), "utf8")).toBe("keep");
  });

  it("refuses to link the shared paths while backend/shared/.env is missing", () => {
    sealed("backend", A, { artisan: "" });
    const result = gate(`link-shared ${A}`);
    expect(result.status).toBe(64);
    expect(result.stderr).toMatch(/\.env/);
  });

  it.each([
    ["deployment-check", "artisan identgineer:deployment-check --no-interaction"],
    ["migrations-pending", "artisan identgineer:migrations-pending --no-interaction"],
    ["backup-database", `artisan identgineer:backup-database ${A} --no-interaction`],
    ["down", "artisan down --retry=60 --no-interaction"],
    ["migrate", "artisan migrate --force --no-interaction"],
    ["optimize", "artisan optimize --no-interaction"],
    ["storage-link", "artisan storage:link --no-interaction"],
    ["up", "artisan up --no-interaction"],
  ])("runs %s as the one Artisan command it names, in the release", (task, expected) => {
    sealed("backend", A, { artisan: "" });
    ok(`artisan ${A} ${task}`);
    // Under umask 077: what Artisan writes (the cached configuration holds every secret of .env) is
    // the account's alone.
    expect(readFileSync(phpLog, "utf8")).toBe(
      `${join(root, "backend/releases", A)}|0077|${expected}\n`,
    );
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
    `rsync --server -logDtpre.iLsfxCIvu . site/releases/${A}/`,
    `rsync --server -tKre.iLsfxCIvu . site/releases/${A}/`,
    `rsync --server -tre.iLs.fxCIvu . site/releases/${A}/`,
    `rsync --server -tre.iLsfxC9Ivu . site/releases/${A}/`,
    `rsync --server -tre.iLs,fxCIvu . site/releases/${A}/`,
    `rsync --server -tre.iLs=fxCIvu . site/releases/${A}/`,
    `rsync --server -tre.iLs-fxCIvu . site/releases/${A}/`,
    `rsync --server -tr . site/releases/${A}/`,
    `rsync --server -rte.iLsfxCIvu . site/releases/${A}/`,
    `rsync -tre.iLsfxCIvu . site/releases/${A}/`,
  ])("refuses %j: no download, no other folder and no option but the deploy's", (command) => {
    ok("init site");
    ok(`prepare site ${A}`);
    const result = gate(command);
    expect(result.status).toBe(64);
    expect(result.stderr).toMatch(/^deploy-gate: /);
  });

  it("refuses an upload into a sealed release", () => {
    sealed("site", A);
    expect(gate(`rsync --server -tre.iLsfxCIvu . site/releases/${A}/`).status).toBe(64);
  });

  it("hands rrsync the release folder alone, to write without deleting, with links munged", () => {
    const log = join(base, "rrsync.log");
    const recorder = join(base, "rrsync");
    writeFileSync(
      recorder,
      `#!/bin/sh\nprintf '%s|%s\\n' "$*" "$SSH_ORIGINAL_COMMAND" >> '${log}'\n`,
    );
    chmodSync(recorder, 0o755);
    settings = [`php=${php}`, `rrsync=${recorder}`];
    ok("init site");
    ok(`prepare site ${A}`);
    ok(`rsync --server -tre.iLsfxCIvu . site/releases/${A}/`);
    expect(readFileSync(log, "utf8")).toBe(
      `-wo -no-del -munge ${join(root, "site/releases", A)}|rsync --server -tre.iLsfxCIvu . ./\n`,
    );
  });

  it("refuses every upload, and says so, when it is given no rrsync", () => {
    settings = [`php=${php}`];
    ok("init site");
    ok(`prepare site ${A}`);
    expect(ok("status site")).toBe(`upload none\nrelease ${A} unsealed\n`);
    const result = gate(`rsync --server -tre.iLsfxCIvu . site/releases/${A}/`);
    expect(result.status).toBe(64);
    expect(result.stderr).toMatch(/rrsync/);
  });

  it.each([
    ["an rrsync that is not there", () => [`rrsync=${join(base, "missing")}`]],
    ["a relative rrsync", () => ["rrsync=rrsync"]],
    ["a relative php", () => ["php=php"]],
    ["a bare word", () => ["php"]],
    ["a setting it does not know", () => ["shell=/bin/sh"]],
  ])("refuses everything when it is given %s", (_what, given) => {
    settings = given();
    const result = gate("status site");
    expect(result.status).toBe(64);
    expect(result.stdout).toBe("");
  });

  describe("an upload by rsync itself, through the key's forced command", () => {
    let source = "";

    /** Runs the rsync client with these options, its ssh running the gate as sshd would. */
    function upload(options: readonly string[]) {
      const ssh = join(base, "ssh");
      const quoted = settings.map((setting) => `'${setting}'`).join(" ");
      writeFileSync(
        ssh,
        `#!/bin/sh\nshift\nSSH_ORIGINAL_COMMAND="$*" exec ${shell} '${GATE}' '${root}' ${quoted}\n`,
      );
      chmodSync(ssh, 0o755);
      return spawnSync(
        "rsync",
        [...options, "-e", ssh, "--", `${source}/`, `deploy-host:site/releases/${A}/`],
        { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } },
      );
    }

    const release = (path = ""): string => join(root, "site/releases", A, path);

    beforeEach(() => {
      source = join(base, "source");
      mkdirSync(join(source, "build"), { recursive: true });
      writeFileSync(join(source, "index.html"), "home");
      writeFileSync(join(source, "build/a.js"), "code");
      ok("init site");
      ok(`prepare site ${A}`);
    });

    it("lands the deploy's own upload in the release folder, and nowhere else", () => {
      const result = upload(["--recursive", "--times", "--chmod=D755,F644"]);
      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(release("index.html"), "utf8")).toBe("home");
      expect(readFileSync(release("build/a.js"), "utf8")).toBe("code");
      expect(existsSync(join(root, "site/index.html"))).toBe(false);
    });

    it("refuses it when it is given no rrsync", () => {
      settings = [`php=${php}`];
      expect(upload(["--recursive", "--times"]).status).not.toBe(0);
      expect(existsSync(release("index.html"))).toBe(false);
    });

    it("plants no link: an upload asking to keep links is refused, and the deploy's skips them", () => {
      symlinkSync(outside, join(source, "esc"));
      expect(upload(["-rlt"]).status).not.toBe(0);
      expect(() => lstatSync(release("esc"))).toThrow();
      upload(["--recursive", "--times"]);
      expect(() => lstatSync(release("esc"))).toThrow();
      expect(readFileSync(release("index.html"), "utf8")).toBe("home");
    });

    it("writes nothing through a link already in the release (rsync -K)", () => {
      symlinkSync(outside, release("esc"));
      mkdirSync(join(source, "esc"));
      writeFileSync(join(source, "esc/owned.txt"), "owned");
      expect(upload(["-rtK"]).status).not.toBe(0);
      expect(existsSync(join(outside, "owned.txt"))).toBe(false);
    });
  });
});
