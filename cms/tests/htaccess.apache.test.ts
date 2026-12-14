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
// (protected/.htaccess for the app directory, protected/public/.htaccess for public/), without PHP:
// index.php is served as its text, which tells a request Laravel would answer from one Apache
// answers itself. Run by the site-apache CI job (pnpm vitest run --project cms-apache); locally
// with IDG_APACHE as for the site (apps/site/README.md, "Apache").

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

/** The app as it is deployed: its secrets and code beside public/, and leftovers a deploy may leave. */
const app = (): string => {
  const root = mkdtempSync(join(tmpdir(), "cms-apache-"));
  const files: Record<string, string> = {
    ".env": PLANTED,
    "composer.json": PLANTED,
    "storage/logs/laravel.log": PLANTED,
    "vendor/autoload.php": PLANTED,
    "public/index.php": FRONT_CONTROLLER,
    "public/css/app.css": "body{}",
    "public/.env": PLANTED,
    "public/.git/config": PLANTED,
    "public/css/.hidden": PLANTED,
    "public/css/app.css.bak": PLANTED,
    "public/css/app.css.ORIG": PLANTED,
    "public/css/app.css~": PLANTED,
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

const LEFTOVERS = [
  "/.env",
  "/.git/config",
  "/css/.hidden",
  "/css/app.css.bak",
  "/css/app.css.ORIG",
  "/css/app.css~",
  "/.well-known/.hidden",
  "/.well-known-not/file",
  "/.htaccess",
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

  it("serves a file of public/ with the headers PHP sends", async () => {
    const answer = await ask(apache, "/css/app.css");
    expect([answer.status, answer.body], apache.errors()).toEqual([200, "body{}"]);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });

  it.each(["/", "/api/pages", "/admin/login", "/.well-known/security.txt", "/index.php"])(
    "leaves %s to Laravel, adding no header of its own",
    async (path) => {
      const answer = await ask(apache, path);
      expect([answer.status, answer.body], apache.errors()).toEqual([200, FRONT_CONTROLLER]);
      expect(hardening(answer)).toEqual({});
    },
  );

  it.each(LEFTOVERS)("answers %s as missing, with the headers", async (path) => {
    const answer = await ask(apache, path);
    expect(answer.status).toBe(404);
    expect(answer.body).not.toContain(PLANTED);
    expect(answer.body).not.toMatch(/Apache\/\d/);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });

  it("lists no folder, and names no version on its refusal", async () => {
    const answer = await ask(apache, "/css/");
    expect(answer.status).toBe(403);
    expect(answer.body).not.toContain("Index of");
    expect(answer.body).not.toContain("app.css");
    expect(answer.body).not.toMatch(/Apache\/\d/);
    expect(hardening(answer)).toEqual(APACHE_HEADERS);
  });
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

  it.each(["/composer.json", "/storage/logs/laravel.log", "/vendor/autoload.php"])(
    "serves nothing outside public/: %s reaches Laravel",
    async (path) => {
      const answer = await ask(apache, path);
      expect(answer.body).not.toContain(PLANTED);
      expect([answer.status, answer.body]).toEqual([200, FRONT_CONTROLLER]);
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
