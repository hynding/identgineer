import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = fileURLToPath(new URL("..", import.meta.url));

/**
 * A copy of the build `www` whose pages are prerendered again for a backend at `cmsOrigin`, which the
 * site tracks itself under with `trackingKey`, as a deployment's are: the account's pages then draw
 * their forms and every page asks for consent. Both builds share one client build. The copy is in
 * a folder of its own for each call, so two at once never write over each other's; remove it when
 * done.
 */
export function buildWithBackend(www: string, cmsOrigin: string, trackingKey: string): string {
  const folder = mkdtempSync(join(tmpdir(), "idg-site-backend-"));
  cpSync(www, folder, { recursive: true });
  const prerender = spawnSync("node", ["scripts/prerender.ts", "--out", folder], {
    cwd: SITE,
    encoding: "utf8",
    env: { ...process.env, IDG_CMS_URL: cmsOrigin, IDG_TRACKING_KEY: trackingKey },
  });
  if (prerender.status !== 0) {
    rmSync(folder, { recursive: true, force: true });
    throw new Error(`The build with a backend could not be prerendered:\n${prerender.stderr}`);
  }
  return folder;
}
