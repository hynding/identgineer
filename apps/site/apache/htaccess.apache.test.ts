import { existsSync, readdirSync } from "node:fs";
import type { Server } from "node:http";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HTACCESS_FILE } from "../scripts/htaccess.ts";
import { siteUrlFrom } from "../scripts/site-url.ts";
import { startStaticServer } from "../scripts/static-server.ts";
import { HOST_MODULES, apacheInstall, startApache, type RunningApache } from "./apache-server.ts";
import { answerDifferences, ask, comparedPaths } from "./compare.ts";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const LOCAL_PORT = Number(process.env.IDG_SITE_PORT ?? 6475);
const APACHE_PORT = Number(process.env.IDG_APACHE_PORT ?? 6476);
const LOCAL = `http://127.0.0.1:${String(LOCAL_PORT)}`;

/** Every file of the built site, by its path in it, the deployment's own included. */
function filesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(WWW, join(entry.parentPath, entry.name)).split("\\").join("/"));
}

// The suite runs Apache over the build, so both must be there: it is never skipped.
describe("the built site", () => {
  it("is there, with its .htaccess", () => {
    expect(existsSync(join(WWW, HTACCESS_FILE)), "build the site first").toBe(true);
  });
});

describe("Apache with the site's .htaccess", () => {
  let local: Server;
  let apache: RunningApache;

  beforeAll(async () => {
    local = await startStaticServer(WWW, LOCAL_PORT);
    apache = await startApache({ install: apacheInstall(), root: WWW, port: APACHE_PORT });
  }, 30_000);

  afterAll(async () => {
    local.close();
    await apache.stop();
  }, 30_000);

  it("answers every path of the site, and every probe, as the local server does", async () => {
    const paths = comparedPaths(filesIn(WWW));
    expect(paths).toContain("/sandbox/");
    expect(paths).toContain(`/${HTACCESS_FILE}`);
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
  }, 120_000);

  it("sends a request for the site's own host to the same address over HTTPS, its query kept", async () => {
    const host = siteUrlFrom(process.env).hostname;
    const answer = await ask(apache.origin, "/sandbox/?component=idg-button", { Host: host });
    expect(answer.status).toBe(308);
    expect(answer.headers.location).toEqual([`https://${host}/sandbox/?component=idg-button`]);
  }, 30_000);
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
