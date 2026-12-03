import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = fileURLToPath(new URL("..", import.meta.url));

/**
 * The ingest key of the property the build with a backend tracks itself under. It is only a key of
 * the right form: the fake CMS the pages talk to has no property, and nothing is ever sent to it.
 */
export const TRACKING_KEY = "pk_site_lighthouse_0123456789";

/**
 * A copy of the build whose pages are prerendered again for a backend at `cmsOrigin` that the site
 * tracks itself under, as a deployment's is: the account's pages then draw their forms and every
 * page asks for consent. Both builds share one client build. Remove the folder when done.
 */
export function buildWithBackend(www: string, cmsOrigin: string): string {
  const folder = mkdtempSync(join(tmpdir(), "idg-lighthouse-backend-"));
  cpSync(www, folder, { recursive: true });
  const prerender = spawnSync("node", ["scripts/prerender.ts", "--out", folder], {
    cwd: SITE,
    encoding: "utf8",
    env: { ...process.env, IDG_CMS_URL: cmsOrigin, IDG_TRACKING_KEY: TRACKING_KEY },
  });
  if (prerender.status !== 0) {
    rmSync(folder, { recursive: true, force: true });
    throw new Error(`The build with a backend could not be prerendered:\n${prerender.stderr}`);
  }
  return folder;
}
