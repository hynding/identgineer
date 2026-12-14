import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// strapi-php's front controller (protected/public/index.php) with plain PHP's built-in server, so CI
// runs it without a Laravel app: before anything can fail it sends the headers every answer carries
// and drops X-Powered-By, and PHP prints no error of its own. An app whose vendor folder is missing
// (a failure before Laravel exists) and the prerendered maintenance page answer with them, on a PHP
// set up as a careless host's is (expose_php and display_errors on).

const PROTECTED = fileURLToPath(new URL("../protected", import.meta.url));
const php = spawnSync("php", ["-r", "echo PHP_VERSION;"], { encoding: "utf8" });
const hasPhp = php.status === 0;
const required = process.env.CI !== undefined && process.env.CI !== "";

/** The headers PHP sends before Laravel can (App\Security\SecurityHeaders::BEFORE_THE_APP). */
const EARLY = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy":
    "accelerometer=(), ambient-light-sensor=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=63072000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

/** A port nothing listens on: one of IDENTITY_LIVE_PORTS when it names a range, else any. */
const freePort = async (): Promise<number> => {
  const range = /^(\d+)-(\d+)$/.exec(process.env.IDENTITY_LIVE_PORTS ?? "");
  const candidates =
    range === null
      ? [0]
      : Array.from(
          { length: Number(range[2]) - Number(range[1]) + 1 },
          (_, index) => Number(range[1]) + index,
        ).sort(() => Math.random() - 0.5);
  for (const candidate of candidates) {
    const port = await new Promise<number | undefined>((resolve) => {
      const server = createServer();
      server.once("error", () => {
        resolve(undefined);
      });
      server.listen(candidate, "127.0.0.1", () => {
        const address = server.address();
        server.close(() => {
          resolve(typeof address === "object" && address !== null ? address.port : undefined);
        });
      });
    });
    if (port !== undefined) return port;
  }
  throw new Error("no free port");
};

/** The app as far as the front controller reaches it: no vendor folder, so Laravel never loads. */
const app = (maintenance: boolean): string => {
  const root = mkdtempSync(join(tmpdir(), "front-controller-"));
  mkdirSync(join(root, "public"));
  mkdirSync(join(root, "app", "Security"), { recursive: true });
  cpSync(join(PROTECTED, "public", "index.php"), join(root, "public", "index.php"));
  cpSync(
    join(PROTECTED, "app", "Security", "SecurityHeaders.php"),
    join(root, "app", "Security", "SecurityHeaders.php"),
  );
  if (maintenance) {
    mkdirSync(join(root, "storage", "framework"), { recursive: true });
    // What `php artisan down --render` writes, reduced to what it sends.
    writeFileSync(
      join(root, "storage", "framework", "maintenance.php"),
      "<?php\nhttp_response_code(503);\nheader('Retry-After: 60');\necho 'Down for maintenance';\nexit;\n",
    );
  }
  return root;
};

interface Running {
  readonly origin: string;
  readonly root: string;
  readonly child: ChildProcess;
}

const serve = async (maintenance: boolean): Promise<Running> => {
  const root = app(maintenance);
  const port = await freePort();
  const child = spawn(
    "php",
    [
      "-d",
      "expose_php=On",
      "-d",
      "display_errors=On",
      "-d",
      "log_errors=Off",
      "-S",
      `127.0.0.1:${String(port)}`,
      join(root, "public", "index.php"),
    ],
    { cwd: join(root, "public"), stdio: "ignore" },
  );
  const origin = `http://127.0.0.1:${String(port)}`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await fetch(origin);
      return { origin, root, child };
    } catch {
      if (Date.now() > deadline || child.exitCode !== null)
        throw new Error("php -S never answered");
      await new Promise((wake) => setTimeout(wake, 100));
    }
  }
};

const stop = async ({ child, root }: Running): Promise<void> => {
  if (child.exitCode === null) {
    await new Promise<void>((resolve) => {
      child.once("exit", () => {
        resolve();
      });
      child.kill("SIGTERM");
    });
  }
  rmSync(root, { recursive: true, force: true });
};

describe("the PHP runtime for strapi-php's front controller", () => {
  it.runIf(required)("is present on CI", () => {
    expect(hasPhp, "CI must have PHP to run the front controller").toBe(true);
  });
});

describe.each([
  { case: "a failure before Laravel exists (no vendor folder)", maintenance: false, status: 500 },
  { case: "the prerendered maintenance page", maintenance: true, status: 503 },
])(
  `strapi-php's front controller, $case${hasPhp ? "" : " (skipped: no php on PATH)"}`,
  ({ maintenance, status }) => {
    let running: Running | undefined;
    beforeAll(async () => {
      if (hasPhp) running = await serve(maintenance);
    }, 20_000);
    afterAll(async () => {
      if (running !== undefined) await stop(running);
    });

    it.skipIf(!hasPhp)(
      "answers with the headers, without X-Powered-By or an error's text",
      async () => {
        if (running === undefined) throw new Error("not running");
        for (const path of ["/", "/api/pages", "/admin/login"]) {
          const response = await fetch(`${running.origin}${path}`);
          const body = await response.text();
          expect(response.status, body).toBe(status);
          const headers = Object.fromEntries(response.headers);
          expect(headers).toMatchObject(EARLY);
          expect(headers["x-powered-by"]).toBeUndefined();
          expect(body).toBe(maintenance ? "Down for maintenance" : "");
        }
      },
    );
  },
);
