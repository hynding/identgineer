import { existsSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWithBackend } from "../scripts/build-with-backend.ts";
import { startStaticServer } from "../scripts/static-server.ts";
import { BACKEND_ORIGIN, BACKEND_SITE_PORT, SITE_PORT, TRACKING_KEY } from "./port";

const SITE = fileURLToPath(new URL("..", import.meta.url));
const WWW = join(SITE, "www");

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
  // The build with a backend, prerendered again from the same client build.
  const withBackend = buildWithBackend(WWW, BACKEND_ORIGIN, TRACKING_KEY);
  const servers = [
    await startStaticServer(WWW, SITE_PORT),
    await startStaticServer(withBackend, BACKEND_SITE_PORT),
  ];
  return async () => {
    await Promise.all(servers.map(close));
    rmSync(withBackend, { recursive: true, force: true });
  };
}
