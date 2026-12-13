import { createServer, type Server } from "node:http";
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
  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", SITE);
      const answer = await fetch(url, { headers: { "accept-encoding": "identity" } });
      const headers = Object.fromEntries(
        [...answer.headers].filter(([name]) => !DROPPED.has(name.toLowerCase())),
      );
      const body = Buffer.from(await answer.arrayBuffer());
      if (url.pathname !== path) {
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
