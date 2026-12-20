import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SCRIPT = fileURLToPath(new URL("../scripts/live-backend.js", import.meta.url));
export const NODE = process.execPath;

/**
 * A stand-in `php` on a PATH of its own (no Composer): `-r` prints the version in the file
 * `php-version`, `artisan` records its environment, `vendor/bin/phpunit` records its arguments and
 * environment (and fails when the file `phpunit-mode` says `fail`), and `-S` serves `/up` (with 503
 * while debug is on in production, as strapi-php refuses then; or, as
 * the file `server-mode` says, fails at boot, fails at boot once, or exits a moment after coming up), recording its
 * arguments, environment and process id.
 */
const FAKE_PHP = `#!${NODE}
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { join } = require("node:path");
const here = __dirname;
const record = (file, value) => appendFileSync(join(here, file), JSON.stringify(value) + "\\n");
const [first, second] = process.argv.slice(2);
if (first === "-r") {
  process.stdout.write(readFileSync(join(here, "php-version"), "utf8"));
} else if (first === "artisan") {
  record("artisan.jsonl", { args: process.argv.slice(2), env: process.env });
} else if (first === "vendor/bin/phpunit") {
  record("phpunit.jsonl", { args: process.argv.slice(2), env: process.env, cwd: process.cwd() });
  if (existsSync(join(here, "phpunit-mode")) && readFileSync(join(here, "phpunit-mode"), "utf8") === "fail") {
    process.stdout.write("FAILURES!\\n");
    process.exit(1);
  }
} else if (first === "-S") {
  const mode = existsSync(join(here, "server-mode")) ? readFileSync(join(here, "server-mode"), "utf8") : "ok";
  record("server.jsonl", { args: process.argv.slice(2), env: process.env, pid: process.pid });
  // busy-once: the first server finds its port taken between the probe and its own listen.
  const busyOnce = mode === "busy-once" && !existsSync(join(here, "busy-done"));
  if (busyOnce) appendFileSync(join(here, "busy-done"), "");
  if (mode === "die-at-boot" || busyOnce) {
    process.stderr.write("Failed to listen on " + second + " (reason: Address already in use)\\n");
    process.exit(1);
  }
  const [host, port] = second.split(":");
  // A production server with debug on refuses every request, /up included, as strapi-php does.
  const refusing = process.env.APP_ENV === "production" && process.env.APP_DEBUG === "true";
  createServer((request, response) => {
    response.statusCode = refusing ? 503 : 200;
    response.end(refusing ? "Service Unavailable" : "up");
  }).listen(Number(port), host);
  if (mode === "die-after-up") setTimeout(() => process.exit(3), 1500);
}
`;

/**
 * A stand-in camis CLI: `scaffold filament <dir>` lays out a Laravel app whose vendor package carries its
 * git checkout, as Composer leaves one it could only clone (and, when the file `scaffold-mode`
 * says `hang`, stops there until killed, as if interrupted mid-scaffold); `build` records its process id in
 * `build.pid`, writes each target's `.camis/manifest.json` with the files listed in `build-manifest`
 * for strapi-php and `build-manifest-strapi` for Strapi (none by default) and, when the file `build-mode` says `hang`, runs until it is killed.
 */
const FAKE_CAMIS = `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const here = import.meta.dirname;
const [command, ...rest] = process.argv.slice(2);
const dir = rest.at(-1);
if (command === "scaffold") {
  for (const sub of ["public", join("storage", "logs"), join("vendor", "acme", "pkg", ".git")]) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  writeFileSync(join(dir, "vendor", "autoload.php"), "<?php\\n");
  writeFileSync(join(dir, "vendor", "acme", "pkg", "src.php"), "<?php\\n");
  writeFileSync(join(dir, "vendor", "acme", "pkg", ".git", "HEAD"), "ref: refs/heads/main\\n");
  // Like camis' scaffold, which has vendor/autoload.php after its first step and goes on for minutes.
  const mode = join(here, "scaffold-mode");
  if (existsSync(mode) && readFileSync(mode, "utf8") === "hang") {
    writeFileSync(join(here, "scaffold.started"), "");
    setInterval(() => {}, 1000);
  }
} else if (command === "build") {
  writeFileSync(join(here, "build.pid"), String(process.pid));
  // The config is the last argument; its targets are strapi-php and strapi beside it, as live-backend.js writes it.
  for (const [target, listed] of [["strapi-php", "build-manifest"], ["strapi", "build-manifest-strapi"]]) {
    const manifest = join(here, listed);
    const files = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : [];
    mkdirSync(join(dir, "..", target, ".camis"), { recursive: true });
    writeFileSync(
      join(dir, "..", target, ".camis", "manifest.json"),
      JSON.stringify({ generator: "camis", files }),
    );
  }
  const mode = join(here, "build-mode");
  if (existsSync(mode) && readFileSync(mode, "utf8") === "hang") setInterval(() => {}, 1000);
}
`;

/** bootstrap/app.php's middleware block in an app scaffolded before camis' endpoint guards. */
export const BOOTSTRAP_BEFORE_ENDPOINT_CORS = `<?php

return Application::configure(basePath: dirname(__DIR__))
    ->withMiddleware(function (Middleware $middleware): void {
        // camis: the Strapi error envelope must wrap every API route, ahead of auth and throttling.
        if (class_exists(\\App\\Http\\Middleware\\StrapiErrors::class)) {
            $middleware->prependToGroup('api', \\App\\Http\\Middleware\\StrapiErrors::class);
            $strapiRoutes = fn (\\Illuminate\\Http\\Request $request): bool => $request->is('api', 'api/*', 'graphql');
            $middleware->trimStrings(except: [$strapiRoutes]);
            $middleware->convertEmptyStringsToNull(except: [$strapiRoutes]);
        }
    })->create();
`;

/** bootstrap/providers.php of an app scaffolded before camis registered its auth provider. */
export const PROVIDERS_BEFORE_AUTH = `<?php

return [
    App\\Providers\\AppServiceProvider::class,
    App\\Providers\\Filament\\AdminPanelProvider::class,
];
`;

export interface Fake {
  readonly root: string;
  readonly live: string;
  readonly env: NodeJS.ProcessEnv;
  /** The directory of the stand-in camis CLI, where `build.pid` lands. */
  readonly camisBin: string;
  readonly records: (
    file: string,
  ) => { args: string[]; env: Record<string, string>; pid: number }[];
}

const roots: string[] = [];

export const fake = (
  options: {
    version?: string;
    serverMode?: string;
    phpunitMode?: "fail";
    /** false: no app yet, and a stand-in `composer` on the PATH for the scaffold. */
    scaffolded?: boolean;
    buildMode?: "hang";
    scaffoldMode?: "hang";
    /** The files camis' manifest for strapi-php lists after a build. */
    manifest?: readonly { path: string; mode: "overwrite" | "seed"; sha256?: string }[];
    /** The files camis' manifest for Strapi lists after a build. */
    strapiManifest?: readonly { path: string; mode: "overwrite" | "seed"; sha256?: string }[];
  } = {},
): Fake => {
  const root = mkdtempSync(join(tmpdir(), "live-backend-"));
  roots.push(root);
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "php"), FAKE_PHP);
  chmodSync(join(bin, "php"), 0o755);
  writeFileSync(join(bin, "php-version"), options.version ?? "80312 8.3.12");
  if (options.serverMode !== undefined) writeFileSync(join(bin, "server-mode"), options.serverMode);
  if (options.phpunitMode !== undefined)
    writeFileSync(join(bin, "phpunit-mode"), options.phpunitMode);
  const camis = join(root, "camis", "packages", "cli", "bin");
  mkdirSync(camis, { recursive: true });
  writeFileSync(join(camis, "camis.mjs"), FAKE_CAMIS);
  if (options.buildMode !== undefined) writeFileSync(join(camis, "build-mode"), options.buildMode);
  if (options.manifest !== undefined) {
    writeFileSync(join(camis, "build-manifest"), JSON.stringify(options.manifest));
  }
  if (options.strapiManifest !== undefined) {
    writeFileSync(join(camis, "build-manifest-strapi"), JSON.stringify(options.strapiManifest));
  }
  if (options.scaffoldMode !== undefined) {
    writeFileSync(join(camis, "scaffold-mode"), options.scaffoldMode);
  }
  const live = join(root, "live");
  const app = join(live, "strapi-php");
  if (options.scaffolded === false) {
    writeFileSync(join(bin, "composer"), `#!${NODE}\n`);
    chmodSync(join(bin, "composer"), 0o755);
  } else {
    for (const dir of ["vendor", "public", "bootstrap", join("storage", "logs")]) {
      mkdirSync(join(app, dir), { recursive: true });
    }
    writeFileSync(join(app, "vendor", "autoload.php"), "<?php\n");
    writeFileSync(join(app, "bootstrap", "providers.php"), PROVIDERS_BEFORE_AUTH);
    writeFileSync(join(app, "bootstrap", "app.php"), BOOTSTRAP_BEFORE_ENDPOINT_CORS);
    writeFileSync(join(live, "strapi-php.scaffolded"), "");
  }
  return {
    root,
    live,
    camisBin: camis,
    env: {
      PATH: bin,
      HOME: root,
      CAMIS_DIR: join(root, "camis"),
      IDENTITY_LIVE_DIR: live,
      // A machine that keeps its test servers to some ports keeps the stand-in's there too.
      ...(process.env.IDENTITY_LIVE_PORTS === undefined
        ? {}
        : { IDENTITY_LIVE_PORTS: process.env.IDENTITY_LIVE_PORTS }),
    },
    records: (file) =>
      existsSync(join(bin, file))
        ? readFileSync(join(bin, file), "utf8")
            .trim()
            .split("\n")
            .map(
              (line) =>
                JSON.parse(line) as { args: string[]; env: Record<string, string>; pid: number },
            )
        : [],
  };
};

/** Runs the live backend script on `setup` with `command`, synchronously. */
export const runFake = (setup: Fake, command: readonly string[], extra: NodeJS.ProcessEnv = {}) =>
  spawnSync(NODE, [SCRIPT, "--", ...command], {
    encoding: "utf8",
    env: { ...setup.env, ...extra },
    timeout: 30_000,
  });

/** Removes every directory `fake` made. */
export const removeFakes = (): void => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
};
