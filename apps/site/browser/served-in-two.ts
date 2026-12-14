import { readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_PORT } from "./port";

/**
 * The origin the two-part server of this worker listens at: one of its own, after the suite's
 * ports, so that it is the origin the page is opened from (and so not another origin to the page)
 * and two workers' servers never share a port.
 */
export const SERVED_IN_TWO_ORIGIN = `http://127.0.0.1:${String(
  SITE_PORT + 10 + Number(process.env.TEST_PARALLEL_INDEX ?? 0),
)}`;

/**
 * The site as a slow connection delivers it: a server in front of the suite's own that answers
 * every request with the site's response, except that one page's document is sent in two parts,
 * split just before the first occurrence of `splitBefore`, the second part held until `release`.
 * The browser lays out and paints what it has of the document meanwhile, as it does on a slow
 * connection, so what it shows of the first part can be compared with what it shows of the whole.
 */
export interface ServedInTwo {
  /** Sends the rest of the document. */
  readonly release: () => void;
  readonly close: () => Promise<void>;
}

const SITE = `http://127.0.0.1:${String(SITE_PORT)}`;
const WWW = fileURLToPath(new URL("../www/", import.meta.url));
/** What a request's target may hold: printable ASCII but space, as a path and query are sent. */
const PRINTABLE = /^[\x21-\x7e]*$/;

/**
 * Every path the built site in `root` has a file at, each mapped to itself: each file, and each
 * folder that has an `index.html`, by its path ending in a slash, as its pages are linked.
 */
export function sitePaths(root: string): Map<string, string> {
  const paths = new Map<string, string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const folder = relative(root, entry.parentPath).split(sep).filter(Boolean);
    const file = `/${[...folder, entry.name].join("/")}`;
    paths.set(file, file);
    if (entry.name === "index.html") {
      const index = `/${folder.map((part) => `${part}/`).join("")}`;
      paths.set(index, index);
    }
  }
  return paths;
}

/**
 * The path to ask the site for, for a request's target: the path as the built site has it, taken
 * from `paths` and not from the request, without the query (the site is files), or nothing for
 * any target that is not a plain path of the site, which is then refused without asking anyone.
 */
export function upstreamPath(
  target: string,
  paths: ReadonlyMap<string, string>,
): string | undefined {
  if (!target.startsWith("/") || target.startsWith("//") || !PRINTABLE.test(target)) {
    return undefined;
  }
  if (target.includes("\\") || target.includes("#")) return undefined;
  const [pathname = ""] = target.split("?", 1);
  const path = paths.get(pathname);
  if (path === undefined || new URL(path, SITE).origin !== SITE) return undefined;
  return path;
}
/** Headers a response loses as it is read whole and sent again, uncompressed. */
const DROPPED = new Set(["content-encoding", "content-length", "transfer-encoding", "connection"]);

export async function serveInTwo(path: string, splitBefore: string): Promise<ServedInTwo> {
  const held: { release?: () => void } = {};
  const released = new Promise<undefined>((resolve) => {
    held.release = () => {
      resolve(undefined);
    };
  });
  const release = () => held.release?.();
  const files = sitePaths(WWW);
  const server: Server = createServer((request, response) => {
    void (async () => {
      const upstream = upstreamPath(request.url ?? "", files);
      if (upstream === undefined) {
        response.writeHead(404).end();
        return;
      }
      const answer = await fetch(`${SITE}${upstream}`, {
        headers: { "accept-encoding": "identity" },
      });
      const headers = Object.fromEntries(
        [...answer.headers].filter(([name]) => !DROPPED.has(name.toLowerCase())),
      );
      const body = Buffer.from(await answer.arrayBuffer());
      if (upstream !== path) {
        response.writeHead(answer.status, headers);
        response.end(body);
        return;
      }
      const text = body.toString("utf8");
      const at = text.indexOf(splitBefore);
      if (at < 0) throw new Error(`${path} has no ${splitBefore}`);
      response.writeHead(answer.status, headers);
      response.write(text.slice(0, at));
      await released;
      response.end(text.slice(at));
    })().catch((error: unknown) => {
      response.destroy(error instanceof Error ? error : new Error(String(error)));
    });
  });
  const { hostname, port } = new URL(SERVED_IN_TWO_ORIGIN);
  await new Promise<void>((resolve) => server.listen(Number(port), hostname, resolve));
  return {
    release: () => {
      release();
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}
