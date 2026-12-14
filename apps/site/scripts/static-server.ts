import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { extname, join, normalize, posix, relative, sep } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { HEADERS_FILE, responseHeaders, type HeadersFile } from "./security-headers.ts";

/** The type each kind of file the site has is sent as. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Every file the server knows the type of is text, which a host compresses; anything else (an
 * image, a font) is already compressed and is sent as it is.
 */
function isText(path: string): boolean {
  return extname(path) in CONTENT_TYPES;
}

/** Brotli when the visitor accepts it, as a host prefers it, then gzip, else none. */
function encodingFor(request: IncomingMessage): "br" | "gzip" | undefined {
  const accepted = (request.headers["accept-encoding"] ?? "")
    .split(",")
    .filter((item) => !/;\s*q=0(\.0*)?\s*$/i.test(item))
    .map((item) => item.split(";")[0]?.trim());
  return (["br", "gzip"] as const).find((encoding) => accepted.includes(encoding));
}

const COMPRESSORS = {
  br: (body: Buffer) =>
    brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
  gzip: (body: Buffer) => gzipSync(body, { level: 6 }),
};

const NOT_FOUND_FILE = "404.html";

/** The one folder of the site whose name starts with a dot: RFC 8615's, which holds `security.txt`. */
const WELL_KNOWN = ".well-known";

/**
 * Whether a file of the built folder (by its path in it) is the deployment's and not the site's, and
 * so is answered as missing: a file or folder whose name starts with a dot (`.htaccess`, a version
 * control folder), but for `.well-known`; a source map; a leftover copy an editor or a deployment
 * may leave beside a file (`LEFTOVER_ENDINGS`); and the headers file.
 */
const LEFTOVER_ENDINGS = ["~", ".bak", ".orig", ".swp"];

export function refusedFile(file: string): boolean {
  // In any case, as Apache's rule matches (`[NC]`): a copy's ending is written in any case
  // (`index.html.BAK`), and a host whose file names ignore case serves `_HEADERS.JSON` too.
  const named = file.toLowerCase();
  const names = named.split("/");
  return (
    names.some((name, index) => name.startsWith(".") && !(index === 0 && name === WELL_KNOWN)) ||
    named.endsWith(".map") ||
    LEFTOVER_ENDINGS.some((ending) => named.endsWith(ending)) ||
    named === HEADERS_FILE
  );
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The file a path names inside the root, or undefined when it would leave the root. */
function resolveInside(root: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  const relative = normalize(decoded).replace(/^[/\\]+/, "");
  const target = join(
    root,
    relative.endsWith(sep) || relative === "" ? `${relative}index.html` : relative,
  );
  return target === root || target.startsWith(root + sep) ? target : undefined;
}

/**
 * Serves a built site the way its deployment does (`.htaccess`, which a test holds to the same
 * answers, but for the few requests Apache answers itself before it reads the file:
 * `ANSWERED_BEFORE_HTACCESS` in `apache/compare.ts`): every response, errors included, carries
 * the headers the build wrote to `_headers.json` for a page or for any other response, and the
 * response that serves a file it names the headers it gives that file; a folder is served by its `index.html`, a folder asked for
 * without its slash is redirected to it, a file of the deployment's (`refusedFile`) and anything
 * else is the 404 page. Text is compressed as every host
 * the site is deployed to compresses it (Brotli, else gzip, by what the visitor accepts), since the
 * size a visitor downloads is what a speed measurement is about.
 */
export function startStaticServer(root: string, port: number, host = "127.0.0.1"): Promise<Server> {
  const headersFile = JSON.parse(readFileSync(join(root, HEADERS_FILE), "utf8")) as HeadersFile;
  const send = (
    request: IncomingMessage,
    response: ServerResponse,
    status: number,
    path: string,
  ): void => {
    const file = relative(root, path).split(sep).join("/");
    const encoding = isText(path) ? encodingFor(request) : undefined;
    const content = readFileSync(path);
    const body = encoding === undefined ? content : COMPRESSORS[encoding](content);
    response
      .writeHead(status, {
        ...responseHeaders(headersFile, file),
        "Content-Type": CONTENT_TYPES[extname(path)] ?? "application/octet-stream",
        ...(isText(path) ? { Vary: "Accept-Encoding" } : {}),
        ...(encoding === undefined ? {} : { "Content-Encoding": encoding }),
        "Content-Length": body.length,
      })
      .end(body);
  };
  const server = createServer((request, response) => {
    // Leading slashes are one: a request target that starts with two would be read as a host.
    const target = (request.url ?? "/").replace(/^\/+/, "/");
    const pathname = new URL(target, "http://localhost").pathname;
    const found = resolveInside(root, pathname);
    const path =
      found !== undefined && refusedFile(relative(root, found).split(sep).join("/"))
        ? undefined
        : found;
    if (path !== undefined && isFile(path)) {
      send(request, response, 200, path);
    } else if (path !== undefined && isFile(join(path, "index.html"))) {
      // Tidied again, so the answer is never a path that starts with two slashes, another host.
      const folder = posix.normalize(pathname).replace(/^\/+/, "");
      response.writeHead(308, { ...headersFile.assets, Location: `/${folder}/` }).end();
    } else {
      send(request, response, 404, join(root, NOT_FOUND_FILE));
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      resolve(server);
    });
  });
}
