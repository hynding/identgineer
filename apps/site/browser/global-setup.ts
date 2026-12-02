import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "../scripts/static-server.ts";
import { BACKEND_ORIGIN, BACKEND_SITE_PORT, SITE_PORT, TRACKING_KEY } from "./port";

const SITE = fileURLToPath(new URL("..", import.meta.url));
const WWW = join(SITE, "www");

/**
 * The build with a backend: a copy of `www`, its pages prerendered again with the backend's address
 * and the site's ingest key, so both builds share one client build. In a folder of its own for each
 * run, so two runs at once never write over each other's.
 */
function buildWithBackend(): string {
  const folder = mkdtempSync(join(tmpdir(), "idg-site-backend-"));
  cpSync(WWW, folder, { recursive: true });
  const prerender = spawnSync("node", ["scripts/prerender.ts", "--out", folder], {
    cwd: SITE,
    encoding: "utf8",
    env: {
      ...process.env,
      IDG_CMS_URL: BACKEND_ORIGIN,
      IDG_TRACKING_KEY: TRACKING_KEY,
    },
  });
  if (prerender.status !== 0) {
    rmSync(folder, { recursive: true, force: true });
    throw new Error(`The build with a backend could not be prerendered:\n${prerender.stderr}`);
  }
  return folder;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  if (!existsSync(WWW)) {
    throw new Error("apps/site/www is missing. Run the site's build first.");
  }
  const withBackend = buildWithBackend();
  const servers = [
    await startStaticServer(WWW, SITE_PORT),
    await startStaticServer(withBackend, BACKEND_SITE_PORT),
  ];
  return async () => {
    await Promise.all(servers.map(close));
    rmSync(withBackend, { recursive: true, force: true });
  };
}
