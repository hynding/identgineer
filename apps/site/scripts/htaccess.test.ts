import { describe, expect, it } from "vitest";
import { htaccess, type HtaccessInput } from "./htaccess";

const INPUT: HtaccessInput = {
  headers: {
    headers: {
      "Cache-Control": "no-cache",
      "Content-Security-Policy": "default-src 'none'; style-src 'self' 'sha256-a+b/c='",
      "X-Frame-Options": "DENY",
    },
    assets: {
      "Cache-Control": "no-cache",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    },
    files: {
      "account/index.html": { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
      "build/p-2b.js": {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "max-age=31536000, immutable",
      },
      "build/p-1a.entry.js": {
        "Cache-Control": "max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      },
      "build/site.esm.js": { "Access-Control-Allow-Origin": "*" },
      "index.html": { "X-Robots-Tag": "noindex" },
    },
  },
  contentTypes: { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" },
  host: "identgineer.example",
};

const EXPECTED = String.raw`# The site's headers and rules for Apache, as shared hosting runs it. The build writes this file
# from the headers it writes to _headers.json, which the local server sends (scripts/prerender.ts):
# do not edit it, build again. A test holds Apache's answers to the local server's.

# A host without a module this file needs refuses every request, rather than serve the site
# without its headers, its types or its refusals.
<IfModule !mod_headers.c>
  Require all denied
</IfModule>
<IfModule !mod_rewrite.c>
  Require all denied
</IfModule>
<IfModule !mod_mime.c>
  Require all denied
</IfModule>
<IfModule !mod_dir.c>
  Require all denied
</IfModule>

# A folder is served by its index.html, and the 404 page answers anything missing.
<IfModule mod_dir.c>
  DirectoryIndex index.html
</IfModule>
ErrorDocument 404 /404.html

# A host's expiry for every file would add its own Expires and Cache-Control beside the site's.
<IfModule mod_expires.c>
  ExpiresActive Off
</IfModule>

<IfModule mod_mime.c>
  AddType "text/html; charset=utf-8" .html
  AddType "text/javascript; charset=utf-8" .js
</IfModule>

<IfModule mod_rewrite.c>
  RewriteEngine On
  # The site's own host (in any case, with its port or its final dot) is asked for over HTTPS only,
  # at the path the visitor sent, escapes and all (decoded, an escaped character would become a
  # separator, a character an address may not hold, or the end of the header), with its query.
  RewriteCond %{HTTPS} !=on
  RewriteCond %{HTTP_HOST} ^identgineer\.example\.?(?::80)?$ [NC]
  RewriteCond %{THE_REQUEST} ^\S+\s+(?:[a-z][a-z0-9+.-]*://[^/\s]*)?(/[^?\s]*) [NC]
  RewriteRule ^ https://identgineer.example%1 [R=308,L,NE]
  # A file whose name starts with a dot (but .well-known), a source map, an editor's or a
  # deployment's leftover copy and the headers file are the deployment's, not the site's, in any case.
  RewriteRule ^\.(?!well-known(?:/|$))|/\.|\.(?:map|bak|orig|swp)$|~$|^_headers\.json$ - [NC,R=404,L]
  # A folder asked for without its slash is redirected to it, and a folder without an index is missing.
  RewriteCond %{REQUEST_FILENAME} -d
  RewriteCond %{REQUEST_FILENAME}/index.html -f
  RewriteRule ^(.*[^/])$ /$1/ [R=308,L,QSD]
  RewriteCond %{REQUEST_FILENAME} -d
  RewriteCond %{REQUEST_FILENAME}/index.html !-f
  RewriteRule ^ - [R=404,L]
</IfModule>

<IfModule mod_headers.c>
  # Every response that is not a page.
  Header always set Cache-Control "no-cache"
  Header always set Content-Security-Policy "default-src 'none'; frame-ancestors 'none'"
  # Every page.
  <FilesMatch "\.html$">
    Header always set Cache-Control "no-cache"
    Header always set Content-Security-Policy "default-src 'none'; style-src 'self' 'sha256-a+b/c='"
    Header always set X-Frame-Options "DENY"
  </FilesMatch>
  # The files with headers of their own, in place of those above.
  <If "%{REQUEST_URI} in { '/', '/index.html' }">
    Header always set X-Robots-Tag "noindex"
  </If>
  <If "%{REQUEST_URI} in { '/account/', '/account/index.html' }">
    Header always set Cache-Control "no-store"
    Header always set X-Robots-Tag "noindex"
  </If>
  <If "%{REQUEST_URI} in { '/build/p-1a.entry.js', '/build/p-2b.js' }">
    Header always set Access-Control-Allow-Origin "*"
    Header always set Cache-Control "max-age=31536000, immutable"
  </If>
  <If "%{REQUEST_URI} in { '/build/site.esm.js' }">
    Header always set Access-Control-Allow-Origin "*"
  </If>
</IfModule>
`;

describe("the site's .htaccess", () => {
  it("is written whole from the headers file, the types and the site's host", () => {
    expect(htaccess(INPUT)).toBe(EXPECTED);
  });

  it("is the same for the same headers, whatever order they were written in", () => {
    const reordered: HtaccessInput = {
      ...INPUT,
      headers: {
        ...INPUT.headers,
        files: Object.fromEntries(Object.entries(INPUT.headers.files).reverse()),
      },
    };
    expect(htaccess(reordered)).toBe(EXPECTED);
  });

  it("refuses a response that is not a page whose header a page would not replace", () => {
    expect(() =>
      htaccess({
        ...INPUT,
        headers: { ...INPUT.headers, assets: { ...INPUT.headers.assets, "X-Only": "assets" } },
      }),
    ).toThrow("X-Only is sent with every response that is not a page, but not with a page");
  });

  it.each([
    ['a "quoted" value', 'a "quoted" value'],
    ["a value with %{TIME} in it", "a value with %{TIME} in it"],
    ["a back\\slash", "a back\\slash"],
    ["two\nlines", "two\nlines"],
  ])("refuses a header value Apache would read otherwise than written: %s", (_name, value) => {
    expect(() =>
      htaccess({
        ...INPUT,
        headers: { ...INPUT.headers, files: { "a.js": { "X-Value": value } } },
      }),
    ).toThrow(`The value of X-Value for a.js cannot be written to .htaccess as it is`);
  });

  it.each(["it's.js", "a b.js", "a%20b.js", "a{b}.js"])(
    "refuses a file whose path Apache would read otherwise than written: %s",
    (path) => {
      expect(() =>
        htaccess({ ...INPUT, headers: { ...INPUT.headers, files: { [path]: { "X-A": "b" } } } }),
      ).toThrow(`${path} cannot be named in .htaccess as it is`);
    },
  );

  it.each([["X-Bad Name"], ["X-Bad:Name"]])(
    "refuses a header name that is not a token: %s",
    (name) => {
      expect(() =>
        htaccess({ ...INPUT, headers: { ...INPUT.headers, files: { "a.js": { [name]: "b" } } } }),
      ).toThrow(`${name} is not a header name`);
    },
  );

  it.each(["identgineer.example/x", "a b", ""])("refuses a host that is not one: %s", (host) => {
    expect(() => htaccess({ ...INPUT, host })).toThrow(`${host} is not a host name`);
  });

  it.each([".js x", "js", '.j"s', "", ".", ".js\nAddHandler cgi-script .png", ".JS"])(
    "refuses to write a type for an extension that is not a dot and lower-case letters or digits: %j",
    (extension) => {
      expect(() =>
        htaccess({ ...INPUT, contentTypes: { [extension]: "text/plain; charset=utf-8" } }),
      ).toThrow(`${extension} is not an extension`);
    },
  );
});
