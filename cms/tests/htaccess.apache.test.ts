import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  HOST_MODULES,
  apacheInstall,
  startApache,
  type RunningApache,
} from "../../apps/site/apache/apache-server.ts";

// A real Apache over the strapi-php app's layout with the protected .htaccess files
// (protected/.htaccess for the app directory, protected/public/.htaccess for public/). Without PHP,
// index.php is served as its text, which tells a request Laravel would answer from one Apache
// answers itself; with a CGI script in its place, as PHP-FPM or CGI hands Apache an answer, Apache
// adds a header only where the answer lacks it. Run by the site-apache CI job from
// cms/vitest.apache.config.ts; locally with IDG_APACHE as for the site (apps/site/README.md,
// "Apache").

const PROTECTED = fileURLToPath(new URL("../protected", import.meta.url));
const PORT = Number(process.env.IDG_CMS_APACHE_PORT ?? 6477);
const FRONT_CONTROLLER = "front controller: Laravel answers here";
const PLANTED = "not for the web";

/** Apache's headers on what it answers itself: PHP's own (App\Security\SecurityHeaders). */
const APACHE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=63072000",
  "cross-origin-resource-policy": "same-origin",
  "x-frame-options": "DENY",
  "permissions-policy":
    "accelerometer=(), ambient-light-sensor=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

/** What the app ships in public/ and what people upload there: served as it is. */
const SERVED: Record<string, string> = {
  "/css/app.css": "body{}",
  "/js/filament/app.js": "void 0;",
  "/fonts/filament/inter.woff2": "font",
  "/favicon.ico": "icon",
  "/robots.txt": "User-agent: *",
  "/uploads/photo.jpg": "photo",
  "/storage/avatar.png": "avatar",
  "/.well-known/acme-challenge/token-for-the-host": "challenge",
};

/** The app as it is deployed: its secrets and code beside public/, and leftovers a deploy may leave. */
const app = (frontController = FRONT_CONTROLLER): string => {
  const root = mkdtempSync(join(tmpdir(), "cms-apache-"));
  const files: Record<string, string> = {
    ".env": PLANTED,
    "composer.json": PLANTED,
    "storage/logs/laravel.log": PLANTED,
    "vendor/autoload.php": PLANTED,
    "public/index.php": frontController,
    ...Object.fromEntries(Object.entries(SERVED).map(([path, text]) => [`public${path}`, text])),
    "public/.env": PLANTED,
    "public/.user.ini": PLANTED,
    "public/.git/config": PLANTED,
    "public/css/.hidden": PLANTED,
    "public/css/app.css.bak": PLANTED,
    "public/css/app.css.ORIG": PLANTED,
    "public/css/app.css~": PLANTED,
    "public/css/app.css.save": PLANTED,
    "public/css/app.css.swo": PLANTED,
    "public/css/app.css.tmp": PLANTED,
    "public/css/app.css.1": PLANTED,
    "public/css/app.css.dist": PLANTED,
    "public/backup.zip": PLANTED,
    "public/site.tar.gz": PLANTED,
    "public/dump.sql": PLANTED,
    "public/notes.txt": PLANTED,
    "public/web.config": PLANTED,
    "public/info.php": PLANTED,
    "public/uploads/shell.php": PLANTED,
    "public/uploads/shell.php.jpg": PLANTED,
    "public/uploads/shell.phtml": PLANTED,
    "public/storage/shell.phar": PLANTED,
    "public/.well-known/.hidden": PLANTED,
    "public/.well-known-not/file": PLANTED,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  cpSync(join(PROTECTED, ".htaccess"), join(root, ".htaccess"));
  cpSync(join(PROTECTED, "public", ".htaccess"), join(root, "public", ".htaccess"));
  return root;
};

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string;
}

const ask = async (apache: RunningApache, path: string): Promise<Answer> => {
  const response = await fetch(`${apache.origin}${path}`, { redirect: "manual" });
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: await response.text(),
  };
};

/** The headers of `answer` that Apache's set names, as sent. */
const hardening = (answer: Answer): Record<string, string> =>
  Object.fromEntries(
    Object.keys(APACHE_HEADERS).flatMap((name) =>
      answer.headers[name] === undefined ? [] : [[name, answer.headers[name]]],
    ),
  );

/** A file of public/ that is not a kind the app ships, or a script anywhere but index.php. */
const LEFTOVERS = [
  "/.env",
  "/.user.ini",
  "/.git/config",
  "/css/.hidden",
  "/css/app.css.bak",
  "/css/app.css.ORIG",
  "/css/app.css~",
  "/css/app.css.save",
  "/css/app.css.swo",
  "/css/app.css.tmp",
  "/css/app.css.1",
  "/css/app.css.dist",
  "/backup.zip",
  "/site.tar.gz",
  "/dump.sql",
  "/notes.txt",
  "/web.config",
  "/info.php",
  "/uploads/shell.php",
  "/uploads/shell.php.jpg",
  "/uploads/shell.phtml",
  "/storage/shell.phar",
  "/.well-known/.hidden",
  "/.well-known-not/file",
  "/.htaccess",
  "/index.php/.env",
];

/**
 * Refused by Apache before it reads any .htaccess, so with its own short page and none of the
 * headers (as for the site: apps/site/apache/compare.ts, ANSWERED_BEFORE_HTACCESS); nothing of the
 * app is served in any.
 */
const ANSWERED_BEFORE_HTACCESS = [
  { path: "/css%2fapp.css", why: "an escaped slash (AllowEncodedSlashes)" },
  { path: "/x%00y", why: "an escaped NUL" },
];

describe.each([
  { layout: "the document root at public/", root: (dir: string) => join(dir, "public") },
  { layout: "the document root at the app directory", root: (dir: string) => dir },
])("Apache with the app's .htaccess files, $layout", ({ root }) => {
  let dir: string;
  let apache: RunningApache;

  beforeAll(async () => {
    dir = app();
    // A host that lists folders unless told not to.
    apache = await startApache({
      install: apacheInstall(),
      root: root(dir),
      port: PORT,
      hostSettings: ["Options +Indexes"],
    });
  }, 30_000);

  afterAll(async () => {
    await apache.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it.each(Object.entries(SERVED))(
    "serves %s, a file of public/, with the headers PHP sends",
    async (path, text) => {
      const answer = await ask(apache, path);
      expect([answer.status, answer.body], apache.errors()).toEqual([200, text]);
      expect(hardening(answer)).toEqual(APACHE_HEADERS);
    },
  );

  // A folder, with its slash or without, and a path with a trailing slash reach Laravel too, which
  // answers them as it does without: Apache redirects none, so no Location names public/.
  it.each([
    "/",
    "/api/pages",
    "/api/pages/",
    "/admin/login",
    "/.well-known/security.txt",
    "/index.php",
    "/css",
    "/css/",
    "/uploads",
  ])("leaves %s to Laravel", async (path) => {
    const answer = await ask(apache, path);
    expect([answer.status, answer.body], apache.errors()).toEqual([200, FRONT_CONTROLLER]);
    expect(answer.headers.location).toBeUndefined();
  });

  it.each(LEFTOVERS)("answers %s as missing, with the headers", async (path) => {
    const answer = await ask(apache, path);
    expect(answer.status).toBe(404);
    expect(answer.body).not.toContain(PLANTED);
    expect(answer.body).not.toMatch(/Apache\/\d/);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });

  it.each(ANSWERED_BEFORE_HTACCESS)(
    "refuses $path, $why, before any .htaccess: without the headers, and serving nothing",
    async ({ path }) => {
      const answer = await ask(apache, path);
      expect(answer.status).toBe(404);
      expect(answer.body).not.toContain(PLANTED);
      expect(answer.body).not.toContain("body{}");
      expect(answer.body).not.toMatch(/Apache\/\d/);
      expect(hardening(answer)).toEqual({});
    },
  );
});

describe("Apache with the app's .htaccess files, the document root at the app directory", () => {
  let dir: string;
  let apache: RunningApache;

  beforeAll(async () => {
    dir = app();
    apache = await startApache({ install: apacheInstall(), root: dir, port: PORT });
  }, 30_000);

  afterAll(async () => {
    await apache.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it.each(["/composer.json", "/storage/logs/laravel.log"])(
    "serves nothing outside public/: %s reaches Laravel",
    async (path) => {
      const answer = await ask(apache, path);
      expect(answer.body).not.toContain(PLANTED);
      expect([answer.status, answer.body]).toEqual([200, FRONT_CONTROLLER]);
    },
  );

  it("serves nothing outside public/: /vendor/autoload.php, a script, is missing", async () => {
    const answer = await ask(apache, "/vendor/autoload.php");
    expect([answer.status, answer.body]).toEqual([404, expect.not.stringContaining(PLANTED)]);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });

  it.each(["/public/", "/public/css", "/css", "/api/pages/"])(
    "redirects %s nowhere, so no Location names public/",
    async (path) => {
      const answer = await ask(apache, path);
      expect([answer.status, answer.body]).toEqual([200, FRONT_CONTROLLER]);
      expect(answer.headers.location).toBeUndefined();
    },
  );

  // The folder itself, named without its slash, is outside what its .htaccess rewrites: Apache
  // refuses it, and still redirects nowhere.
  it("refuses /public, redirecting nowhere", async () => {
    const answer = await ask(apache, "/public");
    expect(answer.status).toBe(403);
    expect(answer.headers.location).toBeUndefined();
    expect(answer.body).not.toMatch(/Apache\/\d/);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });
});

/**
 * index.php as a CGI script (as PHP-FPM or CGI hands Apache an answer): one answer Laravel made,
 * with its headers, and one PHP sent without them, as when PHP fails before Laravel exists.
 */
const CGI_FRONT_CONTROLLER = [
  "#!/bin/sh",
  'case "$REQUEST_URI" in',
  "  */fails-before-laravel)",
  "    printf 'Status: 500 Internal Server Error\\r\\nX-Powered-By: PHP/8.3.0\\r\\nContent-Type: text/html; charset=UTF-8\\r\\n\\r\\n'",
  "    ;;",
  "  *)",
  "    printf 'Status: 200 OK\\r\\nX-Powered-By: PHP/8.3.0\\r\\nContent-Type: application/json\\r\\n'",
  "    printf 'X-Content-Type-Options: nosniff\\r\\nReferrer-Policy: no-referrer\\r\\n'",
  "    printf 'Strict-Transport-Security: max-age=63072000\\r\\nCross-Origin-Resource-Policy: cross-origin\\r\\n'",
  "    printf 'X-Frame-Options: DENY\\r\\nPermissions-Policy: camera=()\\r\\n'",
  '    printf \'Content-Security-Policy: sandbox\\r\\n\\r\\n{"from":"laravel"}\'',
  "    ;;",
  "esac",
  "",
].join("\n");

describe("Apache with the app's .htaccess files and index.php run as a CGI script", () => {
  let dir: string;
  let apache: RunningApache;

  beforeAll(async () => {
    dir = app(CGI_FRONT_CONTROLLER);
    // A host that runs every .php file it is asked for, as many do.
    apache = await startApache({
      install: apacheInstall(),
      root: join(dir, "public"),
      port: PORT,
      modules: ["mpm_prefork", ...HOST_MODULES.filter((name) => name !== "mpm_event"), "cgi"],
      hostSettings: ["Options +ExecCGI", "AddHandler cgi-script .php"],
      scripts: ["index.php"],
    });
  }, 30_000);

  afterAll(async () => {
    await apache.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it("keeps the headers Laravel sent, each once, and drops X-Powered-By", async () => {
    const answer = await ask(apache, "/api/pages");
    expect([answer.status, answer.body], apache.errors()).toEqual([200, '{"from":"laravel"}']);
    expect(hardening(answer)).toEqual({
      ...APACHE_HEADERS,
      "cross-origin-resource-policy": "cross-origin",
      "permissions-policy": "camera=()",
      "content-security-policy": "sandbox",
    });
    expect(answer.headers["x-powered-by"]).toBeUndefined();
  });

  it("gives an answer PHP sent without them the headers, and drops X-Powered-By", async () => {
    const answer = await ask(apache, "/fails-before-laravel");
    expect(answer.status, apache.errors()).toBe(500);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
    expect(answer.headers["x-powered-by"]).toBeUndefined();
  });

  it.each(["/uploads/shell.php", "/uploads/shell.php.jpg", "/info.php"])(
    "runs no script but index.php: %s is missing",
    async (path) => {
      const answer = await ask(apache, path);
      expect(answer.status).toBe(404);
      expect(answer.body).not.toContain(PLANTED);
      expect(hardening(answer)).toEqual(APACHE_HEADERS);
    },
  );
});

describe.each(["rewrite", "headers"])("Apache without mod_%s", (missing) => {
  let dir: string;
  const apaches: RunningApache[] = [];

  beforeAll(async () => {
    dir = app();
    const modules = HOST_MODULES.filter((name) => name !== missing);
    apaches.push(
      await startApache({
        install: apacheInstall(),
        root: join(dir, "public"),
        port: PORT,
        modules,
      }),
    );
  }, 30_000);

  afterAll(async () => {
    for (const apache of apaches.splice(0)) await apache.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it.each(["/css/app.css", "/.env", "/api/pages"])("refuses %s", async (path) => {
    const [apache] = apaches;
    if (apache === undefined) throw new Error("no Apache");
    const answer = await ask(apache, path);
    expect(answer.status).toBe(403);
    expect(answer.body).not.toContain(PLANTED);
  });
});

describe("Apache without mod_rewrite, the document root at the app directory", () => {
  let dir: string;
  let apache: RunningApache;

  beforeAll(async () => {
    dir = app();
    const modules = HOST_MODULES.filter((name) => name !== "rewrite");
    apache = await startApache({ install: apacheInstall(), root: dir, port: PORT, modules });
  }, 30_000);

  afterAll(async () => {
    await apache.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it.each(["/.env", "/composer.json", "/public/css/app.css"])("refuses %s", async (path) => {
    const answer = await ask(apache, path);
    expect(answer.status).toBe(403);
    expect(answer.body).not.toContain(PLANTED);
  });
});
