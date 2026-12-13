import { readFile, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, sep } from "node:path";

/** The policy of the site (apps/site's security page): files of the page's own origin, and no string reaches a script sink. */
export const STRICT_POLICY =
  "default-src 'self'; style-src 'self'; script-src 'self'; require-trusted-types-for 'script'";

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
  return createServer((request, response) => {
    const headers = { "Content-Security-Policy": STRICT_POLICY, "Cache-Control": "no-store" };
    const refuse = (status: number): void => {
      response.writeHead(status, headers);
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
