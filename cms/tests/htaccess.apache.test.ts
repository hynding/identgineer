import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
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
  "/.well-known/acme-challenge/token-for-the-host": "challenge",
};

/**
 * What people may upload (cms/.env.example, CAMIS_UPLOAD_ALLOWED_TYPES: PNG, JPEG and WebP), with
 * the type Apache serves each as, whatever its name says and whatever types the host knows.
 */
const UPLOADED_IMAGES: Record<string, string> = {
  "/uploads/photo.jpg": "image/jpeg",
  "/uploads/photo.jpeg": "image/jpeg",
  "/uploads/PHOTO.PNG": "image/png",
  "/uploads/photo.webp": "image/webp",
  "/uploads/page.svg.png": "image/png",
  "/storage/avatar.png": "image/png",
};

/** A page, or a kind the browser may run or the host may parse, stored as uploaded: never served. */
const UPLOADED_PAGES = [
  "/uploads/s.html",
  "/uploads/s.htm",
  "/uploads/S.HTML",
  "/uploads/s.xhtml",
  "/uploads/s.shtml",
  "/uploads/s.inc",
  "/uploads/s.svg",
  "/uploads/s.svgz",
  "/uploads/s.xml",
  "/uploads/s.txt",
  "/uploads/s.pdf",
  "/uploads/s.gif",
  "/uploads/s.avif",
  "/uploads/s.png.html",
  "/uploads/s.html.png",
  "/uploads/s.jpg.svg",
  "/uploads/s",
  "/storage/s.html",
  "/storage/s.svg",
];

/** Those, asked with an image's name after their own, which a host may serve them for. */
const UPLOADED_PAGES_WITH_A_PATH = [
  "/uploads/s.svg/x.png",
  "/uploads/s.html/x.jpg",
  "/storage/s.html/x.png",
];

const PAGE = "<!doctype html><script>alert(document.domain)</script>";

/** The app as it is deployed: its secrets and code beside public/, and leftovers a deploy may leave. */
const app = (frontController = FRONT_CONTROLLER, planted: Record<string, string> = {}): string => {
  const root = mkdtempSync(join(tmpdir(), "cms-apache-"));
  const files: Record<string, string> = {
    ".env": PLANTED,
    "composer.json": PLANTED,
    "storage/logs/laravel.log": PLANTED,
    "vendor/autoload.php": PLANTED,
    "public/index.php": frontController,
    ...Object.fromEntries(Object.entries(SERVED).map(([path, text]) => [`public${path}`, text])),
    ...Object.fromEntries(Object.keys(UPLOADED_IMAGES).map((path) => [`public${path}`, "image"])),
    ...Object.fromEntries(UPLOADED_PAGES.map((path) => [`public${path}`, PAGE])),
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
    "public/js/filament/app.js.map": PLANTED,
    "public/type.var": PLANTED,
    "public/page.asis": PLANTED,
    "public/css/map.MAP": PLANTED,
    "public/.well-known-not/file": PLANTED,
    "public/uploads/.user.ini": PLANTED,
    "public/storage/.hidden": PLANTED,
    ...planted,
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

/** The answer's header lines as sent, each name lower-cased, a repeated one as often as it came. */
const rawHeaderNames = (apache: RunningApache, path: string): Promise<string[]> =>
  new Promise((resolve, reject) => {
    request(`${apache.origin}${path}`, (response) => {
      response.resume();
      response.on("end", () => {
        resolve(
          response.rawHeaders
            .filter((_, index) => index % 2 === 0)
            .map((name) => name.toLowerCase()),
        );
      });
    })
      .on("error", reject)
      .end();
  });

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
  "/js/filament/app.js.map",
  "/type.var",
  "/page.asis",
  "/css/map.MAP",
  "/.htaccess",
  "/index.php/.env",
  "/uploads/.user.ini",
  "/storage/.hidden",
  "/css/app.css.bak/x.css",
  "/backup.zip/x.js",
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
    // A host that lists folders unless told not to, and serves a file with a path after its name.
    apache = await startApache({
      install: apacheInstall(),
      root: root(dir),
      port: PORT,
      hostSettings: ["Options +Indexes", "AcceptPathInfo On"],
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

  it.each(Object.entries(UPLOADED_IMAGES))(
    "serves %s, an uploaded image, as %s, with the headers",
    async (path, type) => {
      const answer = await ask(apache, path);
      expect([answer.status, answer.body], apache.errors()).toEqual([200, "image"]);
      expect(answer.headers["content-type"]).toBe(type);
      expect(hardening(answer)).toEqual(APACHE_HEADERS);
    },
  );

  it.each([...UPLOADED_PAGES, ...UPLOADED_PAGES_WITH_A_PATH])(
    "answers %s, uploaded, as missing, with the headers",
    async (path) => {
      const answer = await ask(apache, path);
      expect(answer.status).toBe(404);
      expect(answer.body).not.toContain(PAGE);
      expect(hardening(answer)).toEqual(APACHE_HEADERS);
    },
  );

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

  it("serves nothing outside public/: /composer.json reaches Laravel", async () => {
    const answer = await ask(apache, "/composer.json");
    expect([answer.status, answer.body]).toEqual([200, FRONT_CONTROLLER]);
  });

  // Asked under public/storage/, as an upload would be, and not an image: missing.
  it("serves nothing outside public/: /storage/logs/laravel.log is missing", async () => {
    const answer = await ask(apache, "/storage/logs/laravel.log");
    expect([answer.status, answer.body]).toEqual([404, expect.not.stringContaining(PLANTED)]);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });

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

/**
 * A script anywhere but index.php, as a host that hands each of these extensions to its handler
 * would run it: it says so in its answer.
 */
const STAND_IN = [
  "#!/bin/sh",
  "printf 'Status: 200 OK\\r\\nContent-Type: text/html\\r\\n\\r\\nthe script ran'",
  "",
].join("\n");
const RAN = "the script ran";
const STAND_INS = [
  "uploads/shell.php",
  "uploads/SHELL.PHP",
  "uploads/shell.phtml",
  "uploads/shell.phar",
  "uploads/shell.inc",
  "uploads/shell.php.png",
  "uploads/a.php",
  "uploads/page.html",
  "uploads/page.html.png",
  "storage/shell.php",
  "js/handled.js",
];

/**
 * Asked for a script, by its name or with a path after it (which a handler takes as the script's
 * path info), Apache answers missing and runs nothing.
 */
const SCRIPT_PATHS = [
  "/uploads/shell.php",
  "/uploads/SHELL.PHP",
  "/uploads/shell.phtml",
  "/uploads/shell.phar",
  "/uploads/shell.inc",
  "/uploads/shell.php.png",
  "/uploads/page.html",
  "/uploads/page.html.png",
  "/uploads/page.html.png/x.png",
  "/uploads/shell.php/x.png",
  "/uploads/shell.php.png/x.png",
  "/uploads/shell.phtml/a.jpg",
  "/uploads/shell.phar/a",
  "/uploads/shell.php/",
  "/uploads/SHELL.PHP/x.png",
  "/uploads/shell.inc/x.png",
  "/uploads/page.html/x.png",
  "/uploads/a.php/b.php/c.png",
  "/storage/shell.php/x.jpg",
  "/info.php",
  "/info.php/x.png",
  "/index.php/api/pages",
  "/index.php/x.png",
];

describe.each([
  { layout: "the document root at public/", inRoot: "public/", paths: SCRIPT_PATHS },
  {
    layout: "the document root at the app directory",
    inRoot: "",
    paths: [...SCRIPT_PATHS, "/public/uploads/shell.php/x.png", "/public/index.php/api/pages"],
  },
])("Apache with the app's .htaccess files and scripts run as CGI, $layout", ({ inRoot, paths }) => {
  let dir: string;
  let apache: RunningApache;

  beforeAll(async () => {
    dir = app(
      CGI_FRONT_CONTROLLER,
      Object.fromEntries(STAND_INS.map((path) => [`public/${path}`, STAND_IN])),
    );
    // A folder named as a script, holding an image: only an image.
    mkdirSync(join(dir, "public", "uploads", "x.php"));
    writeFileSync(join(dir, "public", "uploads", "x.php", "photo.png"), "image");
    // A host that runs every file with one of these extensions, as many do.
    apache = await startApache({
      install: apacheInstall(),
      root: inRoot === "" ? dir : join(dir, "public"),
      port: PORT,
      modules: ["mpm_prefork", ...HOST_MODULES.filter((name) => name !== "mpm_event"), "cgi"],
      hostSettings: ["Options +ExecCGI", "AddHandler cgi-script .php .phtml .phar .html .inc .js"],
      scripts: ["index.php", ...STAND_INS].map((path) => (inRoot === "" ? `public/${path}` : path)),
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

  it.each(paths)("runs no script but index.php: %s is missing", async (path) => {
    const answer = await ask(apache, path);
    expect(answer.status, apache.errors()).toBe(404);
    expect(answer.body).not.toContain(RAN);
    expect(answer.body).not.toContain('{"from":"laravel"}');
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });

  it("hands no file it serves to a handler, whatever the host maps its extension to", async () => {
    const answer = await ask(apache, "/js/handled.js");
    expect([answer.status, answer.body], apache.errors()).toEqual([200, STAND_IN]);
  });

  it("serves an image in a folder named as a script, as an image", async () => {
    const answer = await ask(apache, "/uploads/x.php/photo.png");
    expect([answer.status, answer.body], apache.errors()).toEqual([200, "image"]);
    expect(answer.headers["content-type"]).toBe("image/png");
  });
});

/**
 * The server settings docs/GOING-LIVE.md gives for the upload folders, from the one file it shows
 * them from: no `.htaccess` is read there, so one put there some other way changes nothing.
 */
const UPLOAD_FOLDERS = readFileSync(
  new URL("../../docs/apache/upload-folders.conf", import.meta.url),
  "utf8",
);
const GOING_LIVE = readFileSync(new URL("../../docs/GOING-LIVE.md", import.meta.url), "utf8");

/**
 * A `.htaccess` that hands images to a script handler, as one put in an upload folder could: in an
 * `<If>` of its own, which Apache applies after public/.htaccess's.
 */
const CHILD_HTACCESS =
  'RewriteEngine On\nOptions +ExecCGI\n<If "true">\n    SetHandler cgi-script\n</If>\n';

/** Both upload folders, as served: uploads/, and storage/, storage:link's link to storage/app/public. */
const UPLOADED_SCRIPTS = ["/uploads/y.png", "/storage/y.png"];

describe("the server settings for the upload folders", () => {
  it("are the ones docs/GOING-LIVE.md shows", () => {
    const shown = [...GOING_LIVE.matchAll(/```apache\n([\s\S]*?)```/g)]
      .map((match) => (match[1] ?? "").replace(/^ {2}/gm, ""))
      .filter((block) => block.includes("AllowOverride None"));
    expect(shown).toEqual([UPLOAD_FOLDERS]);
  });
});

describe.each([
  { settings: "the host's own", documented: false },
  { settings: "the documented ones", documented: true },
])(
  "Apache with a .htaccess put in each upload folder, and $settings server settings",
  ({ documented }) => {
    let dir: string;
    let apache: RunningApache;

    beforeAll(async () => {
      dir = app(CGI_FRONT_CONTROLLER, {
        "public/uploads/y.png": STAND_IN,
        "public/uploads/.htaccess": CHILD_HTACCESS,
        "storage/app/public/y.png": STAND_IN,
        "storage/app/public/.htaccess": CHILD_HTACCESS,
      });
      // public/storage as php artisan storage:link makes it: a link to storage/app/public.
      rmSync(join(dir, "public", "storage"), { recursive: true, force: true });
      symlinkSync(join("..", "storage", "app", "public"), join(dir, "public", "storage"));
      apache = await startApache({
        install: apacheInstall(),
        root: dir,
        port: PORT,
        modules: ["mpm_prefork", ...HOST_MODULES.filter((name) => name !== "mpm_event"), "cgi"],
        scripts: ["public/index.php", "public/uploads/y.png", "storage/app/public/y.png"],
        serverSettings: (site) =>
          documented ? UPLOAD_FOLDERS.replaceAll("/path/to/app", site).split("\n") : [],
      });
    }, 30_000);

    afterAll(async () => {
      await apache.stop();
      rmSync(dir, { recursive: true, force: true });
    }, 30_000);

    it.each(UPLOADED_SCRIPTS)(
      documented
        ? "serves %s as the image it is named, running nothing"
        : "runs %s as a script: nothing in public/.htaccess stops it",
      async (path) => {
        const answer = await ask(apache, path);
        if (documented) {
          expect([answer.status, answer.body], apache.errors()).toEqual([200, STAND_IN]);
          expect(answer.headers["content-type"]).toBe("image/png");
        } else {
          expect(answer.body, apache.errors()).toBe(RAN);
        }
      },
    );
  },
);

/**
 * index.php run inside Apache by a handler that puts its headers where Apache's own go, as mod_php
 * does (CGI and PHP-FPM answers are kept apart from them): a Lua script stands in for it.
 */
const IN_PROCESS_FRONT_CONTROLLER = [
  "function handle(r)",
  '  r.content_type = "application/json"',
  ...Object.keys(APACHE_HEADERS).map((name) => `  r.headers_out["${name}"] = "as Laravel sent it"`),
  '  r:puts(\'{"from":"laravel"}\')',
  "  return apache2.OK",
  "end",
  "",
].join("\n");

/** STAND_IN, run inside Apache. */
const IN_PROCESS_STAND_IN = [
  "function handle(r)",
  '  r.content_type = "text/html"',
  `  r:puts("${RAN}")`,
  "  return apache2.OK",
  "end",
  "",
].join("\n");

describe("Apache with the app's .htaccess files and scripts run inside Apache", () => {
  let dir: string;
  let apache: RunningApache;

  beforeAll(async () => {
    dir = app(
      IN_PROCESS_FRONT_CONTROLLER,
      Object.fromEntries(STAND_INS.map((path) => [`public/${path}`, IN_PROCESS_STAND_IN])),
    );
    apache = await startApache({
      install: apacheInstall(),
      root: join(dir, "public"),
      port: PORT,
      modules: [...HOST_MODULES, "lua"],
      hostSettings: ["AddHandler lua-script .php .phtml .phar .html .inc"],
    });
  }, 30_000);

  it.each(SCRIPT_PATHS)("runs no script but index.php: %s is missing", async (path) => {
    const answer = await ask(apache, path);
    expect(answer.status, apache.errors()).toBe(404);
    expect(answer.body).not.toContain(RAN);
    expect(answer.body).not.toContain('{"from":"laravel"}');
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });

  afterAll(async () => {
    await apache.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it("keeps each header Laravel sent, once", async () => {
    const answer = await ask(apache, "/api/pages");
    expect([answer.status, answer.body], apache.errors()).toEqual([200, '{"from":"laravel"}']);
    expect(hardening(answer)).toEqual(
      Object.fromEntries(Object.keys(APACHE_HEADERS).map((name) => [name, "as Laravel sent it"])),
    );
    const names = await rawHeaderNames(apache, "/api/pages");
    for (const name of Object.keys(APACHE_HEADERS)) {
      expect(
        names.filter((sent) => sent === name),
        name,
      ).toHaveLength(1);
    }
  });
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
