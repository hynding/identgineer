import { readFile, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { contentSecurityPolicy } from "../../apps/site/scripts/security-headers.ts";
import { extname, join, normalize, sep } from "node:path";

/** The policy of the site: its own function writes it, for a page with no inline style and no backend. */
export const STRICT_POLICY = contentSecurityPolicy([]);

/**
 * The development pages under /dev/ (the hydration check) put a string into the page as a server's
 * markup would be, which Trusted Types refuse: they may make one policy, of one name, and nothing else
 * changes. The example itself is served with the site's policy.
 */
const DEVELOPMENT_POLICY = STRICT_POLICY.replace(
  "trusted-types 'none'",
  "trusted-types server-markup",
);

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Serves a built folder with the strict policy on every response, which is what the page is held to. */
export function createStaticServer(directory: string): Server {
  const base = normalize(directory);
  const development = join(base, "dev") + sep;
  return createServer((request, response) => {
    const refuse = (status: number): void => {
      response.writeHead(status, {
        "Content-Security-Policy": STRICT_POLICY,
        "Cache-Control": "no-store",
      });
      response.end();
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      refuse(405);
      return;
    }
    let path: string;
    try {
      const name = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
      path = normalize(join(base, name === "/" ? "index.html" : name));
    } catch {
      refuse(400);
      return;
    }
    if (path !== base && !path.startsWith(base + sep)) {
      refuse(404);
      return;
    }
    // The policy follows the file that is served, after the path is resolved: the text of the URL
    // (`/dev/../index.html`) says nothing about which file it is.
    const headers = {
      "Content-Security-Policy": path.startsWith(development) ? DEVELOPMENT_POLICY : STRICT_POLICY,
      "Cache-Control": "no-store",
    };
    void stat(path)
      .then(async (found) => {
        if (!found.isFile()) {
          refuse(404);
          return;
        }
        const body = await readFile(path);
        response.writeHead(200, {
          ...headers,
          "Content-Type": TYPES[extname(path)] ?? "application/octet-stream",
        });
        response.end(request.method === "HEAD" ? undefined : body);
      })
      .catch(() => {
        refuse(404);
      });
  });
}
