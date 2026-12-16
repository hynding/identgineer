import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { responseHeaders, type HeadersFile } from "../../apps/site/scripts/security-headers.ts";
import { deployBackend, deploySite, rollback, type DeployContext } from "./deploy.ts";
import { checkHealth } from "./health.ts";
import { GateRemote } from "./remote.ts";
import { BACKEND_HEALTH_HEADERS } from "./settings.ts";
import { listenInRange } from "./test-server.ts";
import { SshTransport, type SshTarget, type Transport } from "./transport.ts";

// The deploy end to end, with no host: the real deploy code, the real rsync, and the gate run as
// sshd runs a forced command, by an `ssh` that only does what sshd would (it sets
// SSH_ORIGINAL_COMMAND and runs the gate over a local folder). Two local HTTP servers stand for the
// web server: each serves whatever release `current` points at, as Apache would once the document
// root is the link, with the headers that release's own files say.
const GATE = fileURLToPath(new URL("./remote/deploy-gate.sh", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "deploy-e2e-"));
const root = join(scratch, "server");
const control = join(scratch, "control");
const sshLog = join(scratch, "ssh.log");
const phpLog = join(scratch, "php.log");
const fakeSsh = join(scratch, "ssh");
const fakePhp = join(scratch, "php");

/** Releases the web servers answer 500 for, as a release that does not work would be answered. */
const broken = new Set<string>();
let siteServer: Server;
let backendServer: Server;
let siteUrl: URL;
let backendUrl: URL;

const currentOf = (target: string): string | undefined => {
  const link = join(root, target, "current");
  return existsSync(link) ? readlinkSync(link).replace("releases/", "") : undefined;
};
const previousOf = (target: string): string | undefined => {
  const link = join(root, target, "previous");
  return existsSync(link) ? readlinkSync(link).replace("releases/", "") : undefined;
};
const releasesOf = (target: string): string[] => readdirSync(join(root, target, "releases")).sort();

function serveSite(): Server {
  return createServer((_request, response) => {
    const current = currentOf("site");
    if (current === undefined || broken.has(current)) {
      response.writeHead(500).end();
      return;
    }
    const release = join(root, "site", "current");
    const headers = JSON.parse(readFileSync(join(release, "_headers.json"), "utf8")) as HeadersFile;
    response.writeHead(200, {
      "Content-Type": "text/html",
      ...responseHeaders(headers, "index.html"),
    });
    response.end(readFileSync(join(release, "index.html")));
  });
}

function serveBackend(): Server {
  return createServer((request, response) => {
    const current = currentOf("backend");
    const release = join(root, "backend", "current");
    const serving =
      current !== undefined &&
      !broken.has(current) &&
      existsSync(join(release, ".env")) &&
      !existsSync(join(root, "backend/shared/storage/framework/down"));
    if (request.url !== "/api/_health" || !serving) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(204, BACKEND_HEALTH_HEADERS).end();
  });
}

beforeAll(async () => {
  writeFileSync(
    fakeSsh,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${sshLog}'`,
      "while [ $# -gt 0 ]; do",
      "  case $1 in",
      "    -F|-i|-o|-p|-l) shift 2 ;;",
      "    -T) shift ;;",
      "    --) shift; break ;;",
      '    -*) echo "fake ssh: unexpected option $1" >&2; exit 255 ;;',
      "    *) break ;;",
      "  esac",
      "done",
      "shift",
      `SSH_ORIGINAL_COMMAND="$*" exec sh '${GATE}' '${root}' '${fakePhp}'`,
      "",
    ].join("\n"),
  );
  writeFileSync(
    fakePhp,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$2" >> '${phpLog}'`,
      `[ ! -e '${control}'/"fail-$2" ] || exit 1`,
      "case $2 in",
      `  migrate:status) [ -e '${control}/no-pending' ] && exit 0; exit 2 ;;`,
      "  down) : > storage/framework/down ;;",
      "  up) rm -f storage/framework/down ;;",
      '  identgineer:backup-database) : > "storage/app/backup-$3" ;;',
      "esac",
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(fakeSsh, 0o755);
  chmodSync(fakePhp, 0o755);
  mkdirSync(control);
  siteServer = serveSite();
  backendServer = serveBackend();
  siteUrl = new URL(`http://127.0.0.1:${String(await listenInRange(siteServer, 6980, 6984))}/`);
  backendUrl = new URL(
    `http://127.0.0.1:${String(await listenInRange(backendServer, 6985, 6989))}/`,
  );
});

afterAll(() => {
  siteServer.close();
  backendServer.close();
  rmSync(scratch, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root);
  rmSync(control, { recursive: true, force: true });
  mkdirSync(control);
  rmSync(sshLog, { force: true });
  rmSync(phpLog, { force: true });
  broken.clear();
});

const TARGET: SshTarget = {
  host: "deploy.example.org",
  port: 22,
  user: "deploy",
  keyFile: join(scratch, "key"),
  knownHostsFile: join(scratch, "known_hosts"),
};

function context(log: string[] = [], transport?: Transport): DeployContext {
  return {
    remote: new GateRemote(transport ?? new SshTransport(TARGET, { ssh: fakeSsh, rsync: "rsync" })),
    log: (line) => log.push(line),
    health: (expectation) =>
      checkHealth(expectation, { attempts: 2, delayMs: 1, timeoutMs: 2_000, log: () => undefined }),
    keepReleases: 2,
  };
}

let trees = 0;
/** A built site whose home page names its release, with the headers file the build writes. */
function siteTree(name: string): string {
  const directory = join(scratch, `site-${String((trees += 1))}`);
  const headers: HeadersFile = {
    headers: {
      "Content-Security-Policy": "default-src 'self'",
      "Strict-Transport-Security": "max-age=63072000",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
    assets: {},
    files: {},
  };
  mkdirSync(join(directory, "build"), { recursive: true });
  mkdirSync(join(directory, ".well-known"), { recursive: true });
  writeFileSync(join(directory, "index.html"), `<p>${name}</p>`);
  writeFileSync(join(directory, "_headers.json"), JSON.stringify(headers));
  writeFileSync(join(directory, ".htaccess"), "# rules\n");
  writeFileSync(join(directory, ".well-known/security.txt"), "Contact: x\n");
  writeFileSync(join(directory, "build/app.js"), `console.log(${JSON.stringify(name)});`);
  return directory;
}

function backendTree(): string {
  const directory = join(scratch, `backend-${String((trees += 1))}`);
  mkdirSync(join(directory, "public"), { recursive: true });
  writeFileSync(join(directory, "artisan"), "<?php\n");
  writeFileSync(join(directory, "public/index.php"), "<?php\n");
  writeFileSync(join(directory, "public/.htaccess"), "# rules\n");
  return directory;
}

const ID = (day: number): string => `202612${String(day).padStart(2, "0")}T000000Z-abcdef0`;

const servedPage = async (): Promise<string> => (await fetch(siteUrl)).text();

describe("a site deploy", () => {
  it("serves a release once it is checked, and the one after it, keeping the first as previous (criterion 1)", async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("A"), siteUrl });
    expect(await servedPage()).toBe("<p>A</p>");
    await deploySite(context(), { id: ID(2), directory: siteTree("B"), siteUrl });
    expect(await servedPage()).toBe("<p>B</p>");
    expect([currentOf("site"), previousOf("site")]).toEqual([ID(2), ID(1)]);
    // Byte for byte: every file of the release, hidden ones included.
    expect(readFileSync(join(root, "site/current/.htaccess"), "utf8")).toBe("# rules\n");
    expect(readFileSync(join(root, "site/current/.well-known/security.txt"), "utf8")).toBe(
      "Contact: x\n",
    );
  });

  it("goes back to the release that served when the new one fails its health check, and fails (criterion 2)", async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("A"), siteUrl });
    await deploySite(context(), { id: ID(2), directory: siteTree("B"), siteUrl });
    broken.add(ID(3));
    const log: string[] = [];
    await expect(
      deploySite(context(log), { id: ID(3), directory: siteTree("C"), siteUrl }),
    ).rejects.toThrow(/health check/);
    expect(await servedPage()).toBe("<p>B</p>");
    expect([currentOf("site"), previousOf("site")]).toEqual([ID(2), ID(1)]);
    expect(log.join("\n")).toMatch(/switched back to 20261202T000000Z-abcdef0/);
  });

  it("fails a release whose page is served without a header its build gave it", async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("A"), siteUrl });
    const built = siteTree("B");
    const headers = {
      "Content-Security-Policy": "default-src 'self'",
      "Integrity-Policy": "blocked-destinations=(script)",
      "Strict-Transport-Security": "max-age=63072000",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    };
    writeFileSync(join(built, "_headers.json"), JSON.stringify({ headers, assets: {}, files: {} }));
    // Once the release is checked and sealed, the server is made to send one header fewer than
    // the build says, as a host that ignores part of the .htaccess would.
    const served = join(scratch, "served-headers.json");
    writeFileSync(served, readFileSync(join(siteTree("x"), "_headers.json")));
    const transport = new SshTransport(TARGET, { ssh: fakeSsh, rsync: "rsync" });
    const swapping: Transport = {
      run: async (args) => {
        const result = await transport.run(args);
        if (args[0] === "seal") cpSync(served, join(root, "site/releases", ID(2), "_headers.json"));
        return result;
      },
      upload: (directory, path) => transport.upload(directory, path),
    };
    await expect(
      deploySite(context([], swapping), { id: ID(2), directory: built, siteUrl }),
    ).rejects.toThrow(/health check/);
    expect(currentOf("site")).toBe(ID(1));
  });

  it("leaves current as it was when the upload stops part way, and never seals the release (criterion 4)", async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("A"), siteUrl });
    const transport = new SshTransport(TARGET, { ssh: fakeSsh, rsync: "rsync" });
    const tree = siteTree("B");
    const partial = join(scratch, "partial");
    mkdirSync(partial, { recursive: true });
    cpSync(join(tree, "index.html"), join(partial, "index.html"));
    const interrupted: Transport = {
      run: (args) => transport.run(args),
      upload: async (_directory, path) => {
        await transport.upload(partial, path);
        throw new Error("the connection was lost");
      },
    };
    await expect(
      deploySite(context([], interrupted), { id: ID(2), directory: tree, siteUrl }),
    ).rejects.toThrow(/connection was lost/);
    expect(currentOf("site")).toBe(ID(1));
    expect(await servedPage()).toBe("<p>A</p>");
    expect(existsSync(join(root, "site/sealed", ID(2)))).toBe(false);
  });

  it("leaves current as it was when a file arrives changed, naming the file", async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("A"), siteUrl });
    const transport = new SshTransport(TARGET, { ssh: fakeSsh, rsync: "rsync" });
    const altering: Transport = {
      run: (args) => transport.run(args),
      upload: async (directory, path) => {
        await transport.upload(directory, path);
        writeFileSync(join(root, path, "build/app.js"), "rewritten on the way");
      },
    };
    await expect(
      deploySite(context([], altering), { id: ID(2), directory: siteTree("B"), siteUrl }),
    ).rejects.toThrow(/build\/app\.js differs/);
    expect(currentOf("site")).toBe(ID(1));
    expect(existsSync(join(root, "site/sealed", ID(2)))).toBe(false);
  });

  it("keeps the newest releases, and never removes current or previous however old (criterion 5)", async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("1"), siteUrl });
    await deploySite(context(), { id: ID(2), directory: siteTree("2"), siteUrl });
    // Current is now the oldest release, and previous the newest.
    await rollback(context(), { target: "site", siteUrl, backendUrl });
    for (const day of [3, 4, 5]) {
      broken.add(ID(day));
      await expect(
        deploySite(context(), { id: ID(day), directory: siteTree(String(day)), siteUrl }),
      ).rejects.toThrow(/health check/);
    }
    expect([currentOf("site"), previousOf("site")]).toEqual([ID(1), ID(2)]);
    expect(releasesOf("site")).toEqual([1, 2, 3, 4, 5].map(ID));
    // The two newest (6 and 5), and previous, the oldest of all.
    await deploySite(context(), { id: ID(6), directory: siteTree("6"), siteUrl });
    expect([currentOf("site"), previousOf("site")]).toEqual([ID(6), ID(1)]);
    expect(releasesOf("site")).toEqual([1, 5, 6].map(ID));
    expect(readdirSync(join(root, "site/sealed")).sort()).toEqual(releasesOf("site"));
    // Keeping none still keeps current and previous.
    await deploySite(
      { ...context(), keepReleases: 0 },
      { id: ID(7), directory: siteTree("7"), siteUrl },
    );
    expect(releasesOf("site")).toEqual([6, 7].map(ID));
  });
});

describe("a rollback (criterion 3)", () => {
  beforeEach(async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("A"), siteUrl });
    await deploySite(context(), { id: ID(2), directory: siteTree("B"), siteUrl });
  });

  it("serves the previous release with one run, and the next rollback undoes it", async () => {
    await rollback(context(), { target: "site", siteUrl, backendUrl });
    expect(await servedPage()).toBe("<p>A</p>");
    expect([currentOf("site"), previousOf("site")]).toEqual([ID(1), ID(2)]);
    await rollback(context(), { target: "site", siteUrl, backendUrl });
    expect(await servedPage()).toBe("<p>B</p>");
  });

  it("serves a release named by its id", async () => {
    // Kept, though neither current nor previous once C is deployed.
    await deploySite(
      { ...context(), keepReleases: 3 },
      { id: ID(3), directory: siteTree("C"), siteUrl },
    );
    await rollback(context(), { target: "site", to: ID(1), siteUrl, backendUrl });
    expect(await servedPage()).toBe("<p>A</p>");
  });

  it("reports loudly and leaves things as they are when the release rolled back to fails too", async () => {
    broken.add(ID(1));
    const log: string[] = [];
    await expect(rollback(context(log), { target: "site", siteUrl, backendUrl })).rejects.toThrow(
      /rolled back to 20261201T000000Z-abcdef0, which fails its health check/,
    );
    expect(currentOf("site")).toBe(ID(1));
  });

  it("refuses with nothing to roll back to, or to a release that is not there, and changes nothing", async () => {
    await expect(
      rollback(context(), { target: "site", to: ID(9), siteUrl, backendUrl }),
    ).rejects.toThrow(/not a sealed release/);
    await expect(
      rollback(context(), { target: "site", to: ID(2), siteUrl, backendUrl }),
    ).rejects.toThrow(/already current/);
    expect(currentOf("site")).toBe(ID(2));
    await expect(rollback(context(), { target: "backend", siteUrl, backendUrl })).rejects.toThrow(
      /no previous release/,
    );
  });
});

describe("a backend deploy", () => {
  beforeEach(() => {
    mkdirSync(join(root, "backend/shared"), { recursive: true });
    writeFileSync(join(root, "backend/shared/.env"), "APP_ENV=production\n");
  });

  it("links the shared paths, checks the settings, backs up and migrates in maintenance, then serves", async () => {
    await deployBackend(context(), { id: ID(1), directory: backendTree(), backendUrl });
    expect(currentOf("backend")).toBe(ID(1));
    expect(readlinkSync(join(root, "backend/current/.env"))).toBe(
      join(root, "backend/shared/.env"),
    );
    expect(readFileSync(phpLog, "utf8").split("\n").filter(Boolean)).toEqual([
      "identgineer:deployment-check",
      "optimize",
      "storage:link",
      "migrate:status",
      "down",
      "identgineer:backup-database",
      "migrate",
      "up",
    ]);
    expect(existsSync(join(root, "backend/shared/storage/app", `backup-${ID(1)}`))).toBe(true);
    expect((await fetch(new URL("api/_health", backendUrl))).status).toBe(204);
  });

  it("neither goes into maintenance nor backs up when no migration is pending", async () => {
    writeFileSync(join(control, "no-pending"), "");
    await deployBackend(context(), { id: ID(1), directory: backendTree(), backendUrl });
    expect(readFileSync(phpLog, "utf8")).not.toMatch(/down|backup|migrate\n/);
  });

  it("switches nothing when production refuses the settings", async () => {
    writeFileSync(join(control, "fail-identgineer:deployment-check"), "");
    await expect(
      deployBackend(context(), { id: ID(1), directory: backendTree(), backendUrl }),
    ).rejects.toThrow(/deployment check/);
    expect(currentOf("backend")).toBeUndefined();
    expect(readFileSync(phpLog, "utf8")).not.toMatch(/migrate/);
  });

  it("switches nothing and leaves maintenance when the backup fails, before any migration runs", async () => {
    await deployBackend(context(), { id: ID(1), directory: backendTree(), backendUrl });
    rmSync(phpLog);
    writeFileSync(join(control, "fail-identgineer:backup-database"), "");
    await expect(
      deployBackend(context(), { id: ID(2), directory: backendTree(), backendUrl }),
    ).rejects.toThrow(/backup/);
    expect(currentOf("backend")).toBe(ID(1));
    expect(readFileSync(phpLog, "utf8")).not.toMatch(/^migrate$/m);
    expect((await fetch(new URL("api/_health", backendUrl))).status).toBe(204);
  });

  it("leaves the previous release serving and names the backup to restore when a migration fails", async () => {
    await deployBackend(context(), { id: ID(1), directory: backendTree(), backendUrl });
    writeFileSync(join(control, "fail-migrate"), "");
    await expect(
      deployBackend(context(), { id: ID(2), directory: backendTree(), backendUrl }),
    ).rejects.toThrow(/migration failed.*restore/s);
    expect(currentOf("backend")).toBe(ID(1));
    expect((await fetch(new URL("api/_health", backendUrl))).status).toBe(204);
  });

  it("switches back when the new release fails its health check (criterion 2)", async () => {
    await deployBackend(context(), { id: ID(1), directory: backendTree(), backendUrl });
    broken.add(ID(2));
    await expect(
      deployBackend(context(), { id: ID(2), directory: backendTree(), backendUrl }),
    ).rejects.toThrow(/health check.*migrations.*not undone/s);
    expect(currentOf("backend")).toBe(ID(1));
    expect((await fetch(new URL("api/_health", backendUrl))).status).toBe(204);
  });

  it("refuses a release with no shared settings to link", async () => {
    rmSync(join(root, "backend/shared/.env"));
    await expect(
      deployBackend(context(), { id: ID(1), directory: backendTree(), backendUrl }),
    ).rejects.toThrow(/\.env/);
    expect(currentOf("backend")).toBeUndefined();
  });
});

describe("hostile input (criterion 7)", () => {
  it.each(["$(touch pwned)", "a b", "x;touch pwned", "../../etc", "-rf", "'", "`touch pwned`"])(
    "never sends the release id %j to the server",
    async (id) => {
      await expect(
        rollback(context(), { target: "site", to: id, siteUrl, backendUrl }),
      ).rejects.toThrow(/release id/);
      expect(existsSync(sshLog)).toBe(false);
    },
  );

  it("refuses a tree with a file name a shell would read, before connecting", async () => {
    const tree = siteTree("A");
    writeFileSync(join(tree, "$(touch pwned).html"), "");
    await expect(deploySite(context(), { id: ID(1), directory: tree, siteUrl })).rejects.toThrow(
      /file name/,
    );
    expect(existsSync(sshLog)).toBe(false);
  });

  it("has the gate refuse what gets past the deploy, and runs nothing of it", async () => {
    const transport = new SshTransport(TARGET, { ssh: fakeSsh, rsync: "rsync" });
    for (const token of ["site;touch pwned", "$(touch pwned)", "`touch pwned`", "a'b"]) {
      const result = await transport.run(["status", token]);
      expect(result.status).toBe(64);
    }
    expect(readdirSync(scratch).filter((name) => name.includes("pwned"))).toEqual([]);
    expect(readdirSync(root).filter((name) => name.includes("pwned"))).toEqual([]);
  });

  it("connects with the host's key checked against the known hosts only", async () => {
    await deploySite(context(), { id: ID(1), directory: siteTree("A"), siteUrl });
    const calls = readFileSync(sshLog, "utf8").split("\n").filter(Boolean);
    expect(calls.length).toBeGreaterThan(3);
    for (const call of calls) {
      expect(call).toContain("-o StrictHostKeyChecking=yes");
      expect(call).toContain(`-o UserKnownHostsFile=${TARGET.knownHostsFile}`);
      expect(call).toContain("-o BatchMode=yes");
    }
  });
});
