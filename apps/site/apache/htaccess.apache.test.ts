import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HTACCESS_FILE } from "../scripts/htaccess.ts";
import { siteUrlFrom } from "../scripts/site-url.ts";
import { startStaticServer } from "../scripts/static-server.ts";
import { HOST_MODULES, apacheInstall, startApache, type RunningApache } from "./apache-server.ts";
import {
  ANSWERED_BEFORE_HTACCESS,
  TRANSFER_HEADERS,
  answerDifferences,
  ask,
  comparedPaths,
} from "./compare.ts";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const LOCAL_PORT = Number(process.env.IDG_SITE_PORT ?? 6475);
const APACHE_PORT = Number(process.env.IDG_APACHE_PORT ?? 6476);
const LOCAL = `http://127.0.0.1:${String(LOCAL_PORT)}`;

/**
 * Files a deployment may leave beside the site, which neither server may serve: a version control
 * folder, a hidden file in a folder of the site and in the well-known one, and source maps.
 */
const PLANTED = [
  ".git/config",
  "assets/.env",
  ".well-known/.hidden",
  "build/site.esm.js.map",
  "assets/site.css.map",
  "index.html~",
  "index.html.bak",
  "assets/site.css.orig",
  "build/site.esm.js.swp",
  "index.html.BAK",
  "assets/site.css.Orig",
  "build/site.esm.js.SWP",
  "assets/site.css.MAP",
];

/** Every file of a folder, by its path in it, the deployment's own included. */
function filesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split("\\").join("/"));
}

// The suite runs Apache over the build, so both must be there: it is never skipped.
describe("the built site", () => {
  it("is there, with its .htaccess", () => {
    expect(existsSync(join(WWW, HTACCESS_FILE)), "build the site first").toBe(true);
  });
});

describe("Apache with the site's .htaccess", () => {
  let site: string;
  let local: Server;
  let apache: RunningApache;

  beforeAll(async () => {
    site = mkdtempSync(join(tmpdir(), "site-planted-"));
    cpSync(WWW, site, { recursive: true });
    for (const file of PLANTED) {
      mkdirSync(dirname(join(site, file)), { recursive: true });
      writeFileSync(join(site, file), "not the site's");
    }
    local = await startStaticServer(site, LOCAL_PORT);
    apache = await startApache({ install: apacheInstall(), root: site, port: APACHE_PORT });
  }, 30_000);

  afterAll(async () => {
    local.close();
    await apache.stop();
    rmSync(site, { recursive: true, force: true });
  }, 30_000);

  it("answers every path of the site, every file left beside it and every probe as the local server does", async () => {
    const paths = comparedPaths(filesIn(site));
    expect(paths).toEqual(
      expect.arrayContaining([
        "/sandbox/",
        `/${HTACCESS_FILE}`,
        ...PLANTED.map((file) => `/${file}`),
      ]),
    );
    const differences: string[] = [];
    for (const path of paths) {
      const [here, there] = await Promise.all([ask(LOCAL, path), ask(apache.origin, path)]);
      differences.push(
        ...answerDifferences(
          path,
          { origin: LOCAL, answer: here },
          { origin: apache.origin, answer: there },
        ),
      );
    }
    expect(differences, apache.errors()).toEqual([]);
    console.info(`Apache and the local server answered all ${String(paths.length)} paths alike.`);
    // Neither serves a file left beside the site.
    for (const file of PLANTED)
      expect((await ask(apache.origin, `/${file}`)).status, file).toBe(404);
  }, 120_000);

  // The comparison's exceptions: requests Apache answers itself before it reads the site's file, so
  // with its own short page and none of the site's headers, where the local server adds them.
  it.each(ANSWERED_BEFORE_HTACCESS)(
    "answers $method $path itself, before any .htaccess: $why",
    async ({ method, path, status, type, bodyStart, bodyHolds }) => {
      const [there, here] = await Promise.all([
        ask(apache.origin, path, {}, method),
        ask(LOCAL, path, {}, method),
      ]);
      const own = Object.keys(there.headers).filter((name) => !TRANSFER_HEADERS.has(name));
      expect({ status: there.status, headers: own, type: there.headers["content-type"] }).toEqual({
        status,
        headers: type === undefined ? [] : ["content-type"],
        type: type === undefined ? undefined : [type],
      });
      expect(there.body.startsWith(bodyStart), there.body).toBe(true);
      expect(there.body).toContain(bodyHolds);
      if (bodyStart === "") expect(there.body).toBe("");
      // The local server answers it as any other request, with the site's headers.
      expect(here.headers["strict-transport-security"]).toEqual(["max-age=63072000"]);
    },
    30_000,
  );

  it("sends a request for the site's own host to the same address over HTTPS, its query kept", async () => {
    const host = siteUrlFrom(process.env).hostname;
    const answer = await ask(apache.origin, "/sandbox/?component=idg-button", { Host: host });
    expect(answer.status).toBe(308);
    expect(answer.headers.location).toEqual([`https://${host}/sandbox/?component=idg-button`]);
  }, 30_000);

  // The address is sent on as the visitor wrote it, escapes and all: decoded, an escaped character
  // would become a separator (?, #), a character an address may not hold, or a header's end.
  it.each([
    "/a%20b%22%3Cx%3E",
    "/a%3Fb%23c",
    "/%0d%0aSet-Cookie:x=1",
    "/caf%C3%A9/",
    "/sandbox/?q=a%26b%20c",
  ])(
    "sends %s to the same address over HTTPS, escaped as it was asked for",
    async (path) => {
      const host = siteUrlFrom(process.env).hostname;
      const answer = await ask(apache.origin, path, { Host: host });
      expect([answer.status, answer.headers.location, answer.headers["set-cookie"]]).toEqual([
        308,
        [`https://${host}${path}`],
        undefined,
      ]);
    },
    30_000,
  );

  it.each(["upper", "port", "dot"])(
    "sends a request for the site's own host written with its %s to HTTPS",
    async (form) => {
      const host = siteUrlFrom(process.env).hostname;
      const written =
        { upper: host.toUpperCase(), port: `${host}:80`, dot: `${host}.` }[form] ?? "";
      const answer = await ask(apache.origin, "/sandbox/", { Host: written });
      expect([answer.status, answer.headers.location]).toEqual([308, [`https://${host}/sandbox/`]]);
    },
    30_000,
  );

  it.each(["other.example", "xidentgineer.example", "identgineer.example.other.example"])(
    "serves a request for another host, %s, as it is, without sending it to HTTPS",
    async (host) => {
      const answer = await ask(apache.origin, "/sandbox/", { Host: host });
      expect(answer.status).toBe(200);
    },
    30_000,
  );
});

// Many hosts set an expiry for every file (mod_expires), which adds an Expires header and a
// Cache-Control of its own beside the site's: the file turns it off for the site.
describe("Apache whose host sets an expiry for every file", () => {
  let local: Server;
  let apache: RunningApache;

  beforeAll(async () => {
    local = await startStaticServer(WWW, LOCAL_PORT);
    apache = await startApache({
      install: apacheInstall(),
      root: WWW,
      port: APACHE_PORT,
      modules: [...HOST_MODULES, "expires"],
      hostSettings: ["ExpiresActive On", 'ExpiresDefault "access plus 1 hour"'],
    });
  }, 30_000);

  afterAll(async () => {
    local.close();
    await apache.stop();
  }, 30_000);

  it("answers every path as the local server does, with no expiry of the host's", async () => {
    const differences: string[] = [];
    const paths = comparedPaths(filesIn(WWW));
    for (const path of paths) {
      const [here, there] = await Promise.all([ask(LOCAL, path), ask(apache.origin, path)]);
      differences.push(
        ...answerDifferences(
          path,
          { origin: LOCAL, answer: here },
          { origin: apache.origin, answer: there },
        ),
      );
    }
    expect(differences, apache.errors()).toEqual([]);
    console.info(
      `With the host's expiry on, all ${String(paths.length)} paths were answered alike.`,
    );
  }, 120_000);
});

const PROBED = ["/", "/sandbox/", "/build/site.esm.js", `/${HTACCESS_FILE}`, "/missing"];

// A host without one of these modules would serve the site without its policy, its types, its
// refusals or its folders' pages: the file refuses every request instead.
describe.each(["headers", "rewrite", "mime", "dir"])("Apache without mod_%s", (missing) => {
  let apache: RunningApache;

  beforeAll(async () => {
    apache = await startApache({
      install: apacheInstall(),
      root: WWW,
      port: APACHE_PORT,
      modules: HOST_MODULES.filter((name) => name !== missing),
    });
  }, 30_000);

  afterAll(async () => {
    await apache.stop();
  }, 30_000);

  it("refuses every request rather than serve the site without it", async () => {
    const statuses = await Promise.all(
      PROBED.map(async (path) => [path, (await ask(apache.origin, path)).status] as const),
    );
    expect(statuses).toEqual(PROBED.map((path) => [path, 403]));
  }, 30_000);
});
