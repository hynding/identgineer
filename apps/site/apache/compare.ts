import { request } from "node:http";

/** A response's status and headers: each name in lower case, with every value it was sent with. */
export interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, readonly string[]>>;
}

/** Asks a server for a path exactly as written (fetch would tidy it first), with no compression. */
export function ask(
  origin: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Answer> {
  const { hostname, port } = new URL(origin);
  return new Promise((resolve, reject) => {
    request({ host: hostname, port, path, headers }, (response) => {
      response.resume();
      const sent: Record<string, string[]> = {};
      for (let index = 0; index + 1 < response.rawHeaders.length; index += 2) {
        const name = (response.rawHeaders[index] ?? "").toLowerCase();
        (sent[name] ??= []).push(response.rawHeaders[index + 1] ?? "");
      }
      resolve({ status: response.statusCode ?? 0, headers: sent });
    })
      .on("error", reject)
      .end();
  });
}

/**
 * The headers of the transfer, not of the site: when and by what it was sent, how the body is
 * encoded and its length, how to ask for it again, and the connection's own. A host sets them
 * itself (the local server compresses as a host does, and Apache names the file's date and tag).
 */
const TRANSFER_HEADERS = new Set([
  "accept-ranges",
  "connection",
  "content-encoding",
  "content-length",
  "date",
  "etag",
  "keep-alive",
  "last-modified",
  "server",
  "transfer-encoding",
  "vary",
]);

export interface Served {
  /** The origin of the server that answered, against which a redirect's address is read. */
  readonly origin: string;
  readonly answer: Answer;
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

/** A header's values as compared: a redirect's address as a path on the server that sent it. */
function compared(name: string, { origin, answer }: Served): readonly string[] {
  const values = answer.headers[name] ?? [];
  if (name !== "location") return values;
  return values.map((value) => {
    const address = new URL(value, origin);
    return address.origin === origin ? `${address.pathname}${address.search}` : value;
  });
}

/**
 * How Apache's answer to a path differs from the local server's: its status, then each header that
 * is not the transfer's, by name, with every value it was sent with (so a header sent twice is a
 * difference). A redirect's body is the server's own note, so its type is not compared.
 */
export function answerDifferences(path: string, local: Served, apache: Served): string[] {
  const differences: string[] = [];
  if (local.answer.status !== apache.answer.status) {
    differences.push(
      `${path}: status ${String(local.answer.status)} locally, ${String(apache.answer.status)} from Apache`,
    );
  }
  const redirect = isRedirect(local.answer.status) && isRedirect(apache.answer.status);
  const names = new Set([
    ...Object.keys(local.answer.headers),
    ...Object.keys(apache.answer.headers),
  ]);
  for (const name of [...names].sort()) {
    if (TRANSFER_HEADERS.has(name) || (redirect && name === "content-type")) continue;
    const here = compared(name, local);
    const there = compared(name, apache);
    if (JSON.stringify(here) !== JSON.stringify(there)) {
      differences.push(
        `${path}: ${name} is ${JSON.stringify(local.answer.headers[name] ?? [])} locally, ${JSON.stringify(apache.answer.headers[name] ?? [])} from Apache`,
      );
    }
  }
  return differences;
}

/**
 * Paths a site is commonly probed by, beside its own files: a folder without an index, a hidden
 * file, a path that climbs back out of a folder, an escaped name, a source map, a file with a
 * query, and a path that is nothing.
 */
const PROBES = [
  "/build",
  "/build/",
  "/.git/config",
  "/%2ehtaccess",
  "/build/../index.html",
  "/build/x.js.map",
  "/index.html?query=1",
  "/missing",
  "/missing/",
  "/.well-known/",
];

/**
 * Every path whose answers are compared: each file of the built site by its own address, each
 * folder's index also by the folder's address with and without its slash and with a query (which
 * the redirect drops), then the probes.
 */
export function comparedPaths(files: readonly string[]): string[] {
  const own = files.flatMap((file) => {
    if (file === "index.html") return ["/", "/index.html"];
    if (!file.endsWith("/index.html")) return [`/${file}`];
    const folder = file.slice(0, -"/index.html".length);
    return [`/${folder}`, `/${folder}/`, `/${file}`, `/${folder}?query=1`];
  });
  return [...new Set(own)].sort().concat(PROBES);
}
