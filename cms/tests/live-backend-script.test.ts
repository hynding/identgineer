import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  BOOTSTRAP_BEFORE_ENDPOINT_CORS,
  fake,
  NODE,
  PROVIDERS_BEFORE_AUTH,
  removeFakes,
  runFake,
  SCRIPT,
} from "./fake-php";

/** The sha256 of the public/.htaccess camis writes for strapi-php today, as its manifest gives it. */
const CAMIS_HTACCESS = "83ed81b783c8d54a460bb3831c2ab9d3ef0688674ac03dc6bdf213b3d1ebcb0c";

const run = (camisDir: string | undefined) => {
  const env: NodeJS.ProcessEnv = { ...process.env, CAMIS_DIR: camisDir };
  if (camisDir === undefined) delete env.CAMIS_DIR;
  return spawnSync(NODE, [SCRIPT, "--", "true"], { encoding: "utf8", env });
};

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const stat = existsSync(`/proc/${String(pid)}/stat`)
    ? readFileSync(`/proc/${String(pid)}/stat`, "utf8")
    : "";
  return !/^\d+ \(.*\) Z/.test(stat);
};

type Records = ReturnType<ReturnType<typeof fake>["records"]>;

/**
 * Each server's last boot: a server whose port was taken before it could listen is booted again
 * on another (by a run sharing IDENTITY_LIVE_PORTS), which records it twice.
 */
const booted = (records: Records): Records => [
  ...new Map(records.map((record) => [record.env.DB_DATABASE, record])).values(),
];

describe("cms/scripts/live-backend.js", () => {
  const empty = mkdtempSync(join(tmpdir(), "camis-dir-"));
  afterAll(() => {
    rmSync(empty, { recursive: true, force: true });
    removeFakes();
  });

  it("refuses to run without CAMIS_DIR, before writing anything", () => {
    const result = run(undefined);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("CAMIS_DIR is not set");
    expect(result.stdout).toBe("");
  });

  it("refuses a CAMIS_DIR that is not a camis checkout", () => {
    const result = run(empty);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`CAMIS_DIR does not hold a camis checkout: ${empty}`);
  });

  it("refuses a PHP older than 8.3, naming the one it found", () => {
    const result = runFake(fake({ version: "80210 8.2.10" }), [NODE, "-e", ""]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("PHP 8.2.10 is on PATH; the strapi-php backend needs PHP 8.3");
  });

  it(
    "boots a scaffolded app without Composer on 127.0.0.1 only, and hands the command the description",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      const check = `const b = require(process.env.IDENTITY_LIVE_BACKEND); process.exit(Object.keys(b.servers).length === 10 ? 0 : 3);`;
      const result = runFake(setup, [NODE, "-e", check]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const servers = booted(setup.records("server.jsonl"));
      expect(servers).toHaveLength(10);
      for (const server of servers) expect(server.args[1]).toMatch(/^127\.0\.0\.1:\d+$/);
      // One server answers as Strapi does, so the SDK is checked against both settings.
      const hiding = servers.map((server) => [
        server.env.CAMIS_EMAIL_CONFIRMATION,
        server.env.CAMIS_AUTH_HIDE_ACCOUNT_EXISTENCE,
      ]);
      expect(hiding.filter(([, hide]) => hide === "false")).toEqual([["true", "false"]]);
      expect(hiding.filter(([, hide]) => hide === "true")).toHaveLength(9);
    },
  );

  it(
    "gives the server the ingestion tests break a log of its own, and names each server's log",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      const check = [
        "const b = require(process.env.IDENTITY_LIVE_BACKEND);",
        "const own = b.servers.ingestLimited.log;",
        "const shared = Object.values(b.servers).filter((s) => s.name !== 'ingestLimited');",
        "process.exit(own !== b.mailLog && shared.every((s) => s.log === b.mailLog) ? 0 : 3);",
      ].join(" ");
      const result = runFake(setup, [NODE, "-e", check]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const servers = booted(setup.records("server.jsonl"));
      const own = join(setup.live, "ingestLimited.app.log");
      const ingest = servers.filter((server) =>
        server.env.DB_DATABASE?.endsWith("ingestLimited.sqlite"),
      );
      expect(ingest).toHaveLength(1);
      expect(ingest[0]?.args).toContain(`error_log=${own}`);
      expect(ingest[0]?.env.LOG_CHANNEL).toBe("errorlog");
      for (const server of servers.filter((other) => !ingest.includes(other))) {
        expect(server.args.join(" ")).not.toContain("error_log");
        expect(server.env.LOG_CHANNEL).toBe("single");
      }
    },
  );

  it(
    "serves on the ports IDENTITY_LIVE_PORTS names, one each, when it names a range",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      const result = runFake(setup, [NODE, "-e", ""], { IDENTITY_LIVE_PORTS: "6780-6799" });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const ports = setup
        .records("server.jsonl")
        .map((server) => Number(/^127\.0\.0\.1:(\d+)$/.exec(server.args[1] ?? "")?.[1]));
      expect(ports.length).toBeGreaterThan(0);
      for (const port of ports) {
        expect(port).toBeGreaterThanOrEqual(6780);
        expect(port).toBeLessThanOrEqual(6799);
      }
      expect(new Set(ports).size).toBe(ports.length);
    },
  );

  it.each(["6799-6790", "6790", "0-10", "6790-70000", "a-b"])(
    "refuses IDENTITY_LIVE_PORTS=%s, which is no range of ports, before booting a server",
    (value) => {
      const setup = fake();
      const result = runFake(setup, [NODE, "-e", ""], { IDENTITY_LIVE_PORTS: value });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`IDENTITY_LIVE_PORTS=${value} is not a range of ports`);
      expect(setup.records("server.jsonl")).toEqual([]);
    },
  );

  it("stops when IDENTITY_LIVE_PORTS has too few free ports", { timeout: 30_000 }, () => {
    const setup = fake();
    const result = runFake(setup, [NODE, "-e", ""], { IDENTITY_LIVE_PORTS: "6797-6799" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no free port left in IDENTITY_LIVE_PORTS=6797-6799");
  });

  it(
    "boots a server whose database is missing, one that cannot boot, one whose provider fails to register and one set up unsafely for production, migrating none of them",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      const result = runFake(setup, [NODE, "-e", ""]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const servers = booted(setup.records("server.jsonl"));
      const named = (name: string) =>
        servers.find((server) => server.env.DB_DATABASE?.endsWith(`${name}.sqlite`))?.env ?? {};
      const failing = named("failing");
      expect(existsSync(failing.DB_DATABASE ?? "")).toBe(false);
      // Debug on too: an app that fails while it boots must show nothing even then.
      expect([named("unbootable").CACHE_STORE, named("unbootable").APP_DEBUG]).toEqual([
        "not-a-cache-store",
        "true",
      ]);
      // A provider that throws before the protected one registers, debug on.
      expect([
        named("providerFails").IDENTGINEER_FAIL_WHILE_REGISTERING,
        named("providerFails").APP_DEBUG,
      ]).toEqual(["true", "true"]);
      const misconfigured = named("misconfigured");
      expect([misconfigured.APP_ENV, misconfigured.APP_DEBUG]).toEqual(["production", "true"]);
      expect(misconfigured.API_TOKEN_SALT).toMatch(/^replace-/);
      // Every other server is sound: debug off, the cache and the database of the shared settings.
      const sound = servers.filter(
        (server) =>
          !/(failing|unbootable|providerFails|misconfigured)\.sqlite$/.test(
            server.env.DB_DATABASE ?? "",
          ),
      );
      expect(sound).toHaveLength(6);
      for (const { env } of sound) {
        expect([env.APP_DEBUG, env.CACHE_STORE, env.API_TOKEN_SALT?.length]).toEqual([
          "false",
          "database",
          32,
        ]);
      }
      const migrated = setup
        .records("artisan.jsonl")
        .map((call) => call.env.DB_DATABASE?.replace(/^.*[\\/]/, ""));
      for (const name of ["failing", "unbootable", "providerFails", "misconfigured"]) {
        expect(migrated).not.toContain(`${name}.sqlite`);
      }
      const backend = JSON.parse(readFileSync(join(setup.live, "backend.json"), "utf8")) as {
        servers: Record<string, { url: string }>;
      };
      expect(Object.keys(backend.servers)).toEqual(
        expect.arrayContaining(["failing", "unbootable", "providerFails", "misconfigured"]),
      );
    },
  );

  // Production refuses the log mailer, so the servers send with sendmail into Laravel's log.
  it(
    "sends every server's mail with live-sendmail.js into Laravel's log",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      const app = join(setup.live, "strapi-php");
      const command = `'${NODE}' '${fileURLToPath(new URL("../scripts/live-sendmail.js", import.meta.url))}' '${join(app, "storage", "logs", "laravel.log")}' -i -t`;
      for (const { env } of setup.records("server.jsonl")) {
        expect([env.MAIL_MAILER, env.MAIL_SENDMAIL_PATH]).toEqual(["sendmail", command]);
      }
      // Quoted in the .env, which Laravel's dotenv must still read.
      expect(readFileSync(join(app, ".env"), "utf8")).toContain(
        `\nMAIL_SENDMAIL_PATH="${command}"\n`,
      );
    },
  );

  it(
    "relaxes the ingestion endpoint's rates on every server but the one kept for them",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      const rates = booted(setup.records("server.jsonl")).map((server) => [
        server.env.DB_DATABASE?.replace(/^.*[\\/]/, ""),
        server.env.CAMIS_ENDPOINT_INGEST_EVENT_THROTTLE_PER_MINUTE,
        server.env.INGEST_KEY_RATE_PER_MINUTE,
      ]);
      expect(rates.filter(([, address]) => address !== "1000")).toEqual([
        ["ingestLimited.sqlite", "6", "3"],
      ]);
      expect(rates.filter(([, , key]) => key !== "1000")).toHaveLength(1);
    },
  );

  it(
    "links every server's address changes to the site's page, and relaxes their rates for the run's many requests",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      for (const server of booted(setup.records("server.jsonl"))) {
        expect([
          server.env.CAMIS_EMAIL_CHANGE_URL,
          server.env.CAMIS_ENDPOINT_REQUEST_EMAIL_CHANGE_THROTTLE_PER_MINUTE,
          server.env.CAMIS_ENDPOINT_RESEND_EMAIL_CHANGE_THROTTLE_PER_MINUTE,
          server.env.CAMIS_ENDPOINT_CONFIRM_EMAIL_CHANGE_THROTTLE_PER_MINUTE,
        ]).toEqual(["http://127.0.0.1:5173/account/email/", "1000", "1000", "1000"]);
      }
    },
  );

  it(
    "runs the ingestion, summary, security, deploy and account PHPUnit tests in the app with the shared vector files",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      const [phpunit, ...more] = setup.records("phpunit.jsonl") as unknown as {
        args: string[];
        env: Record<string, string>;
        cwd: string;
      }[];
      expect(more).toEqual([]);
      expect(phpunit?.args).toEqual([
        "vendor/bin/phpunit",
        "--colors=never",
        "tests/Feature/Ingest",
        "tests/Feature/Summary",
        "tests/Feature/Security",
        "tests/Feature/Deploy",
        "tests/Feature/Accounts",
      ]);
      expect(phpunit?.cwd).toBe(join(setup.live, "strapi-php"));
      for (const name of [
        "TRACKING_BATCH_VECTORS",
        "INGEST_NORMALISE_VECTORS",
        "PROPERTY_SUMMARY_VECTORS",
      ]) {
        expect(existsSync(phpunit?.env[name] ?? ""), name).toBe(true);
      }
      // The testing environment comes from phpunit.xml, not from the servers' settings.
      expect(phpunit?.env.APP_ENV).toBeUndefined();
      expect(phpunit?.env.DB_CONNECTION).toBeUndefined();
    },
  );

  it(
    "stops before the PHPUnit tests when camis generates a file the protected code replaces",
    { timeout: 30_000 },
    () => {
      const setup = fake({
        manifest: [
          { path: "app/Hooks/IngestEvent.php", mode: "seed" },
          { path: "app/Providers/AppServiceProvider.php", mode: "overwrite" },
        ],
      });
      const result = runFake(setup, [NODE, "-e", ""]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        "camis now generates app/Providers/AppServiceProvider.php, which cms/protected replaces",
      );
      expect(result.stderr).not.toContain("app/Hooks/IngestEvent.php");
      expect(setup.records("phpunit.jsonl")).toEqual([]);
      expect(setup.records("server.jsonl")).toEqual([]);
    },
  );

  it(
    "stops before the PHPUnit tests when camis generates for Strapi a file the protected code replaces",
    { timeout: 30_000 },
    () => {
      const setup = fake({
        strapiManifest: [
          { path: "src/hooks/issue-ingest-key.ts", mode: "seed" },
          { path: "src/api/property/controllers/rotate-ingest-key.ts", mode: "overwrite" },
        ],
      });
      const result = runFake(setup, [NODE, "-e", ""]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        "camis now generates src/api/property/controllers/rotate-ingest-key.ts for Strapi, which cms/protected replaces",
      );
      expect(result.stderr).not.toContain("src/hooks/issue-ingest-key.ts");
      expect(setup.records("phpunit.jsonl")).toEqual([]);
    },
  );

  it(
    "takes the protected public/.htaccess over the one camis generates, which it replaces on purpose, while camis' file is the one it was written against",
    { timeout: 30_000 },
    () => {
      const setup = fake({
        manifest: [{ path: "public/.htaccess", mode: "overwrite", sha256: CAMIS_HTACCESS }],
      });
      const result = runFake(setup, [NODE, "-e", ""]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    },
  );

  it(
    "stops before the PHPUnit tests when camis' public/.htaccess changes, so the protected one is read again",
    { timeout: 30_000 },
    () => {
      const changed = "0".repeat(64);
      const setup = fake({
        manifest: [{ path: "public/.htaccess", mode: "overwrite", sha256: changed }],
      });
      const result = runFake(setup, [NODE, "-e", ""]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        `camis' public/.htaccess has changed (sha256 ${changed}, not ${CAMIS_HTACCESS})`,
      );
      expect(setup.records("phpunit.jsonl")).toEqual([]);
    },
  );

  it(
    "takes the protected copy of a stub camis seeds, and of a file camis does not write",
    { timeout: 30_000 },
    () => {
      const setup = fake({ manifest: [{ path: "app/Hooks/IngestEvent.php", mode: "seed" }] });
      const result = runFake(setup, [NODE, "-e", ""]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    },
  );

  it("stops before booting any server when the PHPUnit tests fail", { timeout: 30_000 }, () => {
    const setup = fake({ phpunitMode: "fail" });
    const result = runFake(setup, [NODE, "-e", ""]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("vendor/bin/phpunit");
    expect(setup.records("server.jsonl")).toEqual([]);
  });

  it(
    "leaves Laravel's CORS off the ingestion endpoint in an app scaffolded before, once",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      const app = join(setup.live, "strapi-php", "bootstrap", "app.php");
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      const once = readFileSync(app, "utf8");
      expect(once).toBe(
        BOOTSTRAP_BEFORE_ENDPOINT_CORS.replace(
          "            $middleware->convertEmptyStringsToNull(except: [$strapiRoutes]);\n        }\n",
          [
            "            $middleware->convertEmptyStringsToNull(except: [$strapiRoutes]);",
            "        }",
            "        // camis: an endpoint that answers browsers on any origin itself (crossOrigin) is left alone by the app's CORS.",
            "        if (class_exists(\\App\\Http\\Middleware\\StrapiEndpointCors::class)) {",
            "            \\Illuminate\\Http\\Middleware\\HandleCors::skipWhen(\\App\\Http\\Middleware\\StrapiEndpointCors::answers(...));",
            "        }",
            "",
          ].join("\n"),
        ),
      );
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      expect(readFileSync(app, "utf8")).toBe(once);
    },
  );

  it("scaffolds once and keeps no VCS metadata in vendor", { timeout: 30_000 }, () => {
    const setup = fake({ scaffolded: false });
    const result = runFake(setup, [NODE, "-e", ""]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const pkg = join(setup.live, "strapi-php", "vendor", "acme", "pkg");
    expect(existsSync(join(pkg, "src.php"))).toBe(true);
    expect(existsSync(join(pkg, ".git"))).toBe(false);
  });

  it(
    "scaffolds again after a scaffold that was interrupted, keeping nothing of the partial app",
    { timeout: 30_000 },
    async () => {
      const setup = fake({ scaffolded: false, scaffoldMode: "hang" });
      const started = join(setup.camisBin, "scaffold.started");
      const child = spawn(NODE, [SCRIPT, "--", NODE, "-e", ""], {
        env: setup.env,
        stdio: "ignore",
      });
      const exit = new Promise<number | null>((resolve) =>
        child.on("exit", (code) => {
          resolve(code);
        }),
      );
      while (!existsSync(started) && child.exitCode === null) {
        await new Promise((wake) => setTimeout(wake, 50));
      }
      child.kill("SIGINT");
      expect(await exit).toBe(130);
      const app = join(setup.live, "strapi-php");
      writeFileSync(join(app, "partial-leftover"), "");
      rmSync(join(setup.camisBin, "scaffold-mode"));
      const again = runFake(setup, [NODE, "-e", ""]);
      expect(again.stderr).toBe("");
      expect(again.status).toBe(0);
      expect(again.stdout).toContain("scaffolding the Laravel app");
      expect(existsSync(join(app, "partial-leftover"))).toBe(false);
      expect(existsSync(join(app, "vendor", "acme", "pkg", ".git"))).toBe(false);
      const third = runFake(setup, [NODE, "-e", ""]);
      expect(third.status).toBe(0);
      expect(third.stdout).not.toContain("scaffolding the Laravel app");
    },
  );

  it(
    "registers camis' auth provider in an app scaffolded before it, once, after the panel's",
    { timeout: 30_000 },
    () => {
      const setup = fake();
      const providers = join(setup.live, "strapi-php", "bootstrap", "providers.php");
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      const once = readFileSync(providers, "utf8");
      expect(once).toBe(
        PROVIDERS_BEFORE_AUTH.replace(
          "AdminPanelProvider::class,\n",
          "AdminPanelProvider::class,\n    ...(class_exists(\\App\\Providers\\CamisAuthServiceProvider::class) ? [\\App\\Providers\\CamisAuthServiceProvider::class] : []),\n",
        ),
      );
      expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
      expect(readFileSync(providers, "utf8")).toBe(once);
    },
  );

  it("leaves a providers file without the panel's entry as it is", { timeout: 30_000 }, () => {
    const setup = fake();
    const providers = join(setup.live, "strapi-php", "bootstrap", "providers.php");
    const bare = "<?php\n\nreturn [\n    App\\Providers\\AppServiceProvider::class,\n];\n";
    writeFileSync(providers, bare);
    expect(runFake(setup, [NODE, "-e", ""]).status).toBe(0);
    expect(readFileSync(providers, "utf8")).toBe(bare);
  });

  it("makes a fresh APP_KEY on every run", { timeout: 30_000 }, () => {
    const setup = fake();
    const key = () =>
      /^APP_KEY=base64:(\S{44})$/m.exec(
        readFileSync(join(setup.live, "strapi-php", ".env"), "utf8"),
      )?.[1];
    runFake(setup, [NODE, "-e", ""]);
    const first = key();
    runFake(setup, [NODE, "-e", ""]);
    expect(first).toBeDefined();
    expect(key()).toBeDefined();
    expect(key()).not.toBe(first);
  });

  it("gives PHP the settings it writes, never what the shell exported", { timeout: 30_000 }, () => {
    const setup = fake();
    const result = runFake(setup, [NODE, "-e", ""], {
      MAIL_MAILER: "smtp",
      DB_CONNECTION: "mysql",
      APP_ENV: "local",
      CAMIS_CORS_ORIGIN: "*",
      CAMIS_EMAIL_CONFIRMATION: "true",
      SOME_TOKEN: "from-the-shell",
    });
    expect(result.status).toBe(0);
    const environments = [...setup.records("artisan.jsonl"), ...setup.records("server.jsonl")];
    expect(environments.length).toBeGreaterThan(4);
    for (const { env } of environments) {
      expect(env).toMatchObject({
        MAIL_MAILER: "sendmail",
        DB_CONNECTION: "sqlite",
        APP_ENV: "production",
        CAMIS_CORS_ORIGIN: "http://127.0.0.1:5173",
      });
      expect(env.SOME_TOKEN).toBeUndefined();
    }
    const written = readFileSync(join(setup.live, "strapi-php", ".env"), "utf8");
    expect(written).toContain("MAIL_MAILER=sendmail\n");
  });

  it("stops at once when a server fails to boot, with its log", { timeout: 30_000 }, () => {
    const setup = fake({ serverMode: "die-at-boot" });
    const started = Date.now();
    const result = runFake(setup, [NODE, "-e", ""]);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      `the main server exited with code 1; its log, ${join(setup.live, "main.server.log")}`,
    );
    expect(result.stderr).toContain("Failed to listen on 127.0.0.1:");
  });

  it(
    "boots a server again on another port when its port was taken before it could listen",
    { timeout: 30_000 },
    () => {
      const setup = fake({ serverMode: "busy-once" });
      const result = runFake(setup, [NODE, "-e", ""]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const [busy, again, ...others] = setup.records("server.jsonl");
      expect(others).toHaveLength(9);
      expect(again?.env.DB_DATABASE).toBe(busy?.env.DB_DATABASE);
      expect(again?.args[1]).not.toBe(busy?.args[1]);
    },
  );

  it("stops the command and fails when a server dies during the run", { timeout: 30_000 }, () => {
    const setup = fake({ serverMode: "die-after-up" });
    const started = Date.now();
    const result = runFake(setup, [NODE, "-e", "setTimeout(() => {}, 25000)"]);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/the \w+ server exited with code 3/);
  });

  it("stops camis when signalled while it builds, and exits 143", { timeout: 30_000 }, async () => {
    const setup = fake({ buildMode: "hang" });
    const pidFile = join(setup.camisBin, "build.pid");
    const child = spawn(NODE, [SCRIPT, "--", NODE, "-e", ""], { env: setup.env, stdio: "ignore" });
    const exit = new Promise<number | null>((resolve) =>
      child.on("exit", (code) => {
        resolve(code);
      }),
    );
    while (!existsSync(pidFile) && child.exitCode === null) {
      await new Promise((wake) => setTimeout(wake, 50));
    }
    const started = Date.now();
    child.kill("SIGTERM");
    expect(await exit).toBe(143);
    expect(Date.now() - started).toBeLessThan(5_000);
    await new Promise((wake) => setTimeout(wake, 200));
    expect(alive(Number(readFileSync(pidFile, "utf8")))).toBe(false);
    expect(setup.records("server.jsonl")).toEqual([]);
  });

  it(
    "passes SIGTERM on to the command, waits for it, and exits 143 with the servers stopped",
    { timeout: 30_000 },
    async () => {
      const setup = fake();
      const marks = join(setup.root, "marks");
      const command = [
        "const fs = require('node:fs');",
        // The path arrives as an argument, so no value is ever spliced into the code.
        "const marks = process.argv[1];",
        "process.on('SIGTERM', () => { fs.writeFileSync(marks + '.term', ''); setTimeout(() => process.exit(0), 300); });",
        "fs.writeFileSync(marks + '.ready', '');",
        "setTimeout(() => {}, 25000);",
      ].join(" ");
      const child = spawn(NODE, [SCRIPT, "--", NODE, "-e", command, marks], {
        env: setup.env,
        stdio: "ignore",
      });
      const exit = new Promise<number | null>((resolve) =>
        child.on("exit", (code) => {
          resolve(code);
        }),
      );
      while (!existsSync(`${marks}.ready`) && child.exitCode === null) {
        await new Promise((wake) => setTimeout(wake, 50));
      }
      child.kill("SIGTERM");
      expect(await exit).toBe(143);
      expect(existsSync(`${marks}.term`)).toBe(true);
      await new Promise((wake) => setTimeout(wake, 200));
      for (const server of setup.records("server.jsonl")) expect(alive(server.pid)).toBe(false);
    },
  );
});
