import type { HeadersFile } from "./security-headers.ts";

/** Where the build writes the file, in `www`. */
export const HTACCESS_FILE = ".htaccess";

export interface HtaccessInput {
  /** What the local server sends (`_headers.json`): the one source of both. */
  readonly headers: HeadersFile;
  /** The type each kind of file is sent as, by its extension (`CONTENT_TYPES`). */
  readonly contentTypes: Readonly<Record<string, string>>;
  /** The site's own host, which is asked for over HTTPS only. */
  readonly host: string;
}

type Headers = Readonly<Record<string, string>>;

// A header's name is an RFC 9110 token. A value is written in double quotes, where Apache reads a
// backslash as an escape and a percent sign as a format (`%{NAME}e`), so neither may be in one; a
// path is written in an expression's single quotes, so it holds only what an address may hold
// unescaped and no quote.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const PLAIN_VALUE = /^[^"\\%\r\n]*$/;
const PLAIN_PATH = /^[A-Za-z0-9._~/-]+$/;
const HOST_NAME = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/;
const EXTENSION = /^\.[a-z0-9]+$/;

function checkedValue(name: string, value: string, where: string): string {
  if (!HEADER_NAME.test(name)) throw new Error(`${name} is not a header name`);
  if (!PLAIN_VALUE.test(value)) {
    throw new Error(`The value of ${name} for ${where} cannot be written to .htaccess as it is`);
  }
  return value;
}

function checkedExtension(extension: string): string {
  if (!EXTENSION.test(extension)) throw new Error(`${extension} is not an extension`);
  return extension;
}

function setHeaders(headers: Headers, where: string, indent: string): string[] {
  return Object.keys(headers)
    .sort()
    .map(
      (name) =>
        `${indent}Header always set ${name} "${checkedValue(name, headers[name] ?? "", where)}"`,
    );
}

/** The addresses that serve a file: a folder's index is also its folder's address. */
function addresses(file: string): string[] {
  if (!PLAIN_PATH.test(file)) throw new Error(`${file} cannot be named in .htaccess as it is`);
  if (file === "index.html") return ["/", "/index.html"];
  if (file.endsWith("/index.html")) return [`/${file.slice(0, -"index.html".length)}`, `/${file}`];
  return [`/${file}`];
}

/** The files given the same headers of their own, in one section each, in order of address. */
function fileSections(files: Readonly<Record<string, Headers>>): string[] {
  const groups = new Map<string, { headers: Headers; files: string[] }>();
  const byAddress = Object.keys(files)
    .map((file) => ({ file, address: addresses(file)[0] ?? "" }))
    .sort((first, second) => (first.address < second.address ? -1 : 1));
  for (const { file } of byAddress) {
    const headers = files[file] ?? {};
    const key = JSON.stringify(
      Object.keys(headers)
        .sort()
        .map((name) => [name, headers[name]]),
    );
    const group = groups.get(key) ?? { headers, files: [] };
    group.files.push(file);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap(({ headers, files: named }) => {
    const list = named.flatMap(addresses).map((address) => `'${address}'`);
    return [
      `  <If "%{REQUEST_URI} in { ${list.join(", ")} }">`,
      ...setHeaders(headers, named.join(", "), "    "),
      "  </If>",
    ];
  });
}

/**
 * A page replaces each header of every other response with its own, so a header sent with every
 * response that is not a page and not with a page would reach the pages too.
 */
function checkPagesReplaceAssets({ headers, assets }: HeadersFile): void {
  for (const name of Object.keys(assets)) {
    if (!(name in headers)) {
      throw new Error(
        `${name} is sent with every response that is not a page, but not with a page`,
      );
    }
  }
}

const MODULES = ["mod_headers", "mod_rewrite", "mod_mime", "mod_dir"];

/**
 * The `.htaccess` of the built site, for Apache on shared hosting: the same headers as the local
 * server sends, for every page, every other response and each file the headers file names, with the
 * same types, the same redirects and the same refusals. Without a module it needs, a host refuses
 * every request (403) rather than serve the site without its policy.
 */
export function htaccess({ headers, contentTypes, host }: HtaccessInput): string {
  if (!HOST_NAME.test(host)) throw new Error(`${host} is not a host name`);
  checkPagesReplaceAssets(headers);
  const types = Object.keys(contentTypes)
    .sort()
    .map(
      (extension) =>
        `  AddType "${checkedValue("Content-Type", contentTypes[extension] ?? "", extension)}" ${checkedExtension(extension)}`,
    );
  return [
    "# The site's headers and rules for Apache, as shared hosting runs it. The build writes this file",
    "# from the headers it writes to _headers.json, which the local server sends (scripts/prerender.ts):",
    "# do not edit it, build again. A test holds Apache's answers to the local server's.",
    "",
    "# A host without a module this file needs refuses every request, rather than serve the site",
    "# without its headers, its types or its refusals.",
    ...MODULES.flatMap((module) => [
      `<IfModule !${module}.c>`,
      "  Require all denied",
      "</IfModule>",
    ]),
    "",
    "# A folder is served by its index.html, and the 404 page answers anything missing.",
    "<IfModule mod_dir.c>",
    "  DirectoryIndex index.html",
    "</IfModule>",
    "ErrorDocument 404 /404.html",
    "",
    "# A host's expiry for every file would add its own Expires and Cache-Control beside the site's.",
    "<IfModule mod_expires.c>",
    "  ExpiresActive Off",
    "</IfModule>",
    "",
    "<IfModule mod_mime.c>",
    ...types,
    "</IfModule>",
    "",
    "<IfModule mod_rewrite.c>",
    "  RewriteEngine On",
    "  # The site's own host (in any case, with its port or its final dot) is asked for over HTTPS only,",
    "  # at the path the visitor sent, escapes and all (decoded, an escaped character would become a",
    "  # separator, a character an address may not hold, or the end of the header), with its query.",
    "  RewriteCond %{HTTPS} !=on",
    `  RewriteCond %{HTTP_HOST} ^${host.split(".").join("\\.")}\\.?(?::80)?$ [NC]`,
    "  RewriteCond %{THE_REQUEST} ^\\S+\\s+(?:[a-z][a-z0-9+.-]*://[^/\\s]*)?(/[^?\\s]*) [NC]",
    `  RewriteRule ^ https://${host}%1 [R=308,L,NE]`,
    "  # A file whose name starts with a dot (but .well-known), a source map, an editor's or a",
    "  # deployment's leftover copy and the headers file are the deployment's, not the site's, in any case.",
    "  RewriteRule ^\\.(?!well-known(?:/|$))|/\\.|\\.(?:map|bak|orig|swp)$|~$|^_headers\\.json$ - [NC,R=404,L]",
    "  # A folder asked for without its slash is redirected to it, and a folder without an index is missing.",
    "  RewriteCond %{REQUEST_FILENAME} -d",
    "  RewriteCond %{REQUEST_FILENAME}/index.html -f",
    "  RewriteRule ^(.*[^/])$ /$1/ [R=308,L,QSD]",
    "  RewriteCond %{REQUEST_FILENAME} -d",
    "  RewriteCond %{REQUEST_FILENAME}/index.html !-f",
    "  RewriteRule ^ - [R=404,L]",
    "</IfModule>",
    "",
    "<IfModule mod_headers.c>",
    "  # Every response that is not a page.",
    ...setHeaders(headers.assets, "every response that is not a page", "  "),
    "  # Every page.",
    '  <FilesMatch "\\.html$">',
    ...setHeaders(headers.headers, "every page", "    "),
    "  </FilesMatch>",
    "  # The files with headers of their own, in place of those above.",
    ...fileSections(headers.files),
    "</IfModule>",
    "",
  ].join("\n");
}
