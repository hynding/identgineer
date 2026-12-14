import { readFile, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { contentSecurityPolicy } from "../../apps/site/scripts/security-headers.ts";
import { extname, join, normalize, sep } from "node:path";

/** The policy of the site: its own function writes it, for a page with no inline style and no backend. */
export const STRICT_POLICY = contentSecurityPolicy([]);

const POLICY_NAME_CHARACTERS = new Set(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.#=/@%",
);

/**
 * The site's policy, with the Trusted Types policies that an example creates itself allowed by name
 * (nothing else about the policy changes: `trusted-types 'none'` is the one directive that does).
 * Vue creates one called `vue` as it loads. Under the site's `'none'` that is reported as a violation,
 * and Vue then cannot set markup from a string, which it does for a run of 20 or more static
 * elements: such an app must name `vue`. Naming it has a price: that policy passes every string
 * through, so `v-html` and every other markup Vue sets from a string is no longer held by Trusted
 * Types, and the app must sanitise it or not use it.
 */
export function policyFor(names: readonly string[]): string {
  for (const name of names) {
    if (
      name === "" ||
      Array.from(name).some((character) => !POLICY_NAME_CHARACTERS.has(character))
    ) {
      throw new Error(`${JSON.stringify(name)} is not a Trusted Types policy name`);
    }
  }
  if (names.length === 0) return STRICT_POLICY;
  return STRICT_POLICY.split("; ")
    .map((directive) =>
      directive === "trusted-types 'none'" ? `trusted-types ${names.join(" ")}` : directive,
    )
    .join("; ");
}

/**
 * The development pages under /dev/ (the hydration check) put a string into the page as a server's
 * markup would be, which Trusted Types refuse: they may make one policy more, of one name, and nothing
 * else changes. The example itself is served with the site's policy.
 */
function developmentPolicy(names: readonly string[]): string {
  return policyFor(["server-markup", ...names]);
}

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Serves a built folder with the strict policy on every response, which is what the page is held to. */
export function createStaticServer(
  directory: string,
  trustedTypePolicies: readonly string[] = [],
): Server {
  const base = normalize(directory);
  const servedPolicy = policyFor(trustedTypePolicies);
  const servedDevelopmentPolicy = developmentPolicy(trustedTypePolicies);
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
      "Content-Security-Policy": path.startsWith(development)
        ? servedDevelopmentPolicy
        : servedPolicy,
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
