import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { readCmsText } from "./model";

// strapi-php's production check with plain PHP, so CI runs it without a Laravel app: in production
// the app refuses to serve while debug is on, an application key, token secret or mail credential
// is missing or a placeholder, or the admin's session cookie is not Secure, HttpOnly and SameSite.
// The live contract (cms/tests/live) sees a misconfigured server refuse every request.

const RUNNER = fileURLToPath(new URL("./deployment-check.php", import.meta.url));
const php = spawnSync("php", ["-r", "echo PHP_VERSION;"], { encoding: "utf8" });
const hasPhp = php.status === 0;
const required = process.env.CI !== undefined && process.env.CI !== "";

type Settings = Record<string, string | boolean | null | (string | null)[]>;

const directory = mkdtempSync(join(tmpdir(), "deployment-check-"));
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

/** What the check refuses in each of `cases`, one list of problems each. */
const check = (...cases: Settings[]): string[][] => {
  const file = join(directory, `${randomBytes(6).toString("hex")}.json`);
  writeFileSync(file, JSON.stringify(cases));
  const result = spawnSync("php", [RUNNER, file], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`php failed: ${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout) as string[][];
};

// Fake secrets, made for each run, so no value here could be mistaken for a real one.
const random = (bytes: number): string => randomBytes(bytes).toString("hex");

/** A production configuration the check accepts. */
const sound = (): Settings => ({
  "app.env": "production",
  "app.debug": false,
  "app.cipher": "AES-256-CBC",
  "app.key": `base64:${randomBytes(32).toString("base64")}`,
  "camis.api_tokens.salt": random(16),
  "camis.transfer_tokens.salt": random(16),
  "camis.admin_auth.secret": random(32),
  "mail.default": "smtp",
  "mail.mailers.smtp.host": "smtp.mail.test",
  "mail.mailers.smtp.username": "cms",
  "mail.mailers.smtp.password": random(12),
  "database.default": "mysql",
  "database.connections.mysql.driver": "mysql",
  "database.connections.mysql.password": random(12),
  "session.secure": true,
  "session.http_only": true,
  "session.same_site": "strict",
  "camis.upload.allowed_types": ["image/png", "image/jpeg", "image/webp"],
});

/** The settings each problem names: the variable it begins with. */
const named = (problems: readonly string[]): string[] =>
  problems.map((problem) => /^[A-Z_]+/.exec(problem)?.[0] ?? problem);

describe("the PHP runtime for strapi-php's production check", () => {
  it.runIf(required)("is present on CI", () => {
    expect(hasPhp, "CI must have PHP to run the production check").toBe(true);
  });
});

describe.skipIf(!hasPhp)(
  `strapi-php's production check, with plain PHP${hasPhp ? "" : " (skipped: no php on PATH)"}`,
  () => {
    it("accepts a sound production configuration, and checks nothing outside production", () => {
      expect(
        check(sound(), { ...sound(), "app.env": "local", "app.debug": true, "app.key": "" }),
      ).toEqual([[], []]);
    });

    it.each(["local", "development", "testing"])("leaves APP_ENV=%s unchecked", (env) => {
      expect(check({ ...sound(), "app.env": env, "app.debug": true })).toEqual([[]]);
    });

    // Fails closed: a name that is not one of the development ones is taken for production.
    it.each([
      ["prod", "prod"],
      ["Production", "Production"],
      ["staging", "staging"],
      ["Local", "Local"],
      ["unset", null],
    ])("checks APP_ENV=%s as production", (_name, env) => {
      const [problems = []] = check({ ...sound(), "app.env": env, "app.debug": true });
      expect(named(problems)).toEqual(["APP_DEBUG"]);
    });

    it("refuses a change of address's link over plain http to another machine, and takes none", () => {
      const problems = check(
        { ...sound(), "camis-email-change.url": "http://site.example/account/email/" },
        { ...sound(), "camis-email-change.url": "https://site.example/account/email/?x" },
        { ...sound(), "camis-email-change.url": "https://site.example/account/email/" },
        { ...sound(), "camis-email-change.url": "http://127.0.0.1:5173/account/email/" },
        { ...sound(), "camis-email-change.url": "https://user:pw@site.example/account/email/" },
        { ...sound(), "camis-email-change.url": "" },
      );
      expect(problems.map(named)).toEqual([
        ["CAMIS_EMAIL_CHANGE_URL"],
        ["CAMIS_EMAIL_CHANGE_URL"],
        [],
        [],
        ["CAMIS_EMAIL_CHANGE_URL"],
        [],
      ]);
      expect(problems[0]?.[0]).not.toContain("site.example");
    });

    // camis' own rule, by which it answers every request for a change of address 503: held to it by
    // protected/tests/Feature/Accounts/EmailChangeTest.php.
    it.each([
      "https://bücher.example/account/email/",
      "https://site_a.example/account/email/",
      "https://site.example/é/",
      "https://site.example/account\\email/",
      "https://site.example:/account/email/",
      "https://site.example/account/email/\n",
    ])("refuses a change of address's link camis would not send (%j)", (url) => {
      const [problems = []] = check({ ...sound(), "camis-email-change.url": url });
      expect(named(problems)).toEqual(["CAMIS_EMAIL_CHANGE_URL"]);
    });

    it.each([
      "https://xn--bcher-kva.example/account/email/",
      "HTTPS://Site.example:8443/account/email/",
      "http://[::1]:8080/account/email/",
      "https://site.example",
    ])("takes a change of address's link camis sends (%s)", (url) => {
      expect(check({ ...sound(), "camis-email-change.url": url })).toEqual([[]]);
    });

    it("refuses the variable's earlier name alone, saying which one is read now", () => {
      const old = { "app.earlier_email_change_url": "https://site.example/account/email/" };
      const [alone = [], both = []] = check(
        { ...sound(), ...old },
        { ...sound(), ...old, "camis-email-change.url": "https://site.example/account/email/" },
      );
      expect(alone).toHaveLength(1);
      expect(alone[0]).toMatch(/^CAMIS_EMAIL_CHANGE_URL is not set.* IDG_EMAIL_CHANGE_URL/);
      expect(alone[0]).not.toContain("site.example");
      expect(both).toEqual([]);
    });

    it("refuses debug in production", () => {
      const [problems = []] = check({ ...sound(), "app.debug": true });
      expect(named(problems)).toEqual(["APP_DEBUG"]);
    });

    // protected/config/app.php reads debug as off in production whatever APP_DEBUG says, and keeps
    // what it said as app.requested_debug, so the setting is still refused until it is fixed.
    it("refuses APP_DEBUG=true in production though debug was read as off", () => {
      const [problems = []] = check({ ...sound(), "app.requested_debug": true });
      expect(named(problems)).toEqual(["APP_DEBUG"]);
    });

    it.each([
      ["missing", null],
      ["empty", ""],
      ["the example's placeholder", "replace-with-a-key"],
      ["not base64", "base64:not a key!"],
      ["16 bytes, for another cipher", `base64:${randomBytes(16).toString("base64")}`],
      ["31 characters", "k".repeat(31)],
    ])("refuses an APP_KEY that is %s", (_name, key) => {
      const [problems = []] = check({ ...sound(), "app.key": key });
      expect(named(problems)).toEqual(["APP_KEY"]);
    });

    it("accepts an APP_KEY of 32 characters, as Laravel takes one without base64:", () => {
      expect(check({ ...sound(), "app.key": random(16) })).toEqual([[]]);
    });

    it.each([
      ["API_TOKEN_SALT", "camis.api_tokens.salt", 16],
      ["TRANSFER_TOKEN_SALT", "camis.transfer_tokens.salt", 16],
      ["ADMIN_JWT_SECRET", "camis.admin_auth.secret", 32],
    ])("refuses %s missing, a placeholder or too short", (variable, key, length) => {
      const answers = check(
        { ...sound(), [key]: null },
        { ...sound(), [key]: "" },
        { ...sound(), [key]: "replace-with-random-salt" },
        { ...sound(), [key]: "REPLACE-WITH-AT-LEAST-32-RANDOM-BYTES" },
        { ...sound(), [key]: "x".repeat(length - 1) },
      );
      for (const problems of answers) expect(named(problems)).toEqual([variable]);
      expect(check({ ...sound(), [key]: "x".repeat(length) })).toEqual([[]]);
    });

    it("refuses missing or placeholder SMTP credentials", () => {
      const answers = check(
        { ...sound(), "mail.mailers.smtp.username": null },
        { ...sound(), "mail.mailers.smtp.password": "" },
        { ...sound(), "mail.mailers.smtp.password": "replace-me" },
        { ...sound(), "mail.mailers.smtp.password": "secret" },
        { ...sound(), "mail.mailers.smtp.host": "replace-with-the-host" },
      );
      expect(answers.map(named)).toEqual([
        ["MAIL_USERNAME"],
        ["MAIL_PASSWORD"],
        ["MAIL_PASSWORD"],
        ["MAIL_PASSWORD"],
        ["MAIL_HOST"],
      ]);
    });

    it("reads SMTP credentials from MAIL_URL when it is set", () => {
      const url = (password: string) => `smtp://cms:${password}@smtp.mail.test:587`;
      const withUrl = (value: string): Settings => ({
        ...sound(),
        "mail.mailers.smtp.url": value,
        "mail.mailers.smtp.username": null,
        "mail.mailers.smtp.password": null,
      });
      const answers = check(withUrl(url(random(12))), withUrl(url("replace-me")));
      expect(answers.map(named)).toEqual([[], ["MAIL_URL"]]);
    });

    it("asks the credential of the mailer in use, and none of a mailer that needs none", () => {
      const answers = check(
        { ...sound(), "mail.default": "postmark", "services.postmark.key": "replace-me" },
        { ...sound(), "mail.default": "resend", "services.resend.key": null },
        { ...sound(), "mail.default": "ses", "services.ses.key": "k", "services.ses.secret": "" },
        { ...sound(), "mail.default": "sendmail", "mail.mailers.smtp.password": null },
        // Neither key: the AWS SDK takes the host's credentials (an IAM role).
        { ...sound(), "mail.default": "ses", "services.ses.key": null, "services.ses.secret": "" },
      );
      expect(answers.map(named)).toEqual([
        ["POSTMARK_API_KEY"],
        ["RESEND_API_KEY"],
        ["AWS_SECRET_ACCESS_KEY"],
        [],
        [],
      ]);
    });

    // Account mail (a confirmation, a password reset) would reach no one.
    it.each(["log", "array"])("refuses MAIL_MAILER=%s", (mailer) => {
      const [problems = []] = check({ ...sound(), "mail.default": mailer });
      expect(named(problems)).toEqual(["MAIL_MAILER"]);
    });

    it("reads the transport of a mailer by its name", () => {
      const answers = check(
        { ...sound(), "mail.default": "outbox", "mail.mailers.outbox.transport": "log" },
        { ...sound(), "mail.default": "outbox", "mail.mailers.outbox.transport": "sendmail" },
      );
      expect(answers.map(named)).toEqual([["MAIL_MAILER"], []]);
    });

    it("accepts a failover or round robin only when each of its mailers passes", () => {
      const pool = (transport: string, mailers: string[]): Settings => ({
        ...sound(),
        "mail.default": transport,
        [`mail.mailers.${transport}.transport`]: transport,
        [`mail.mailers.${transport}.mailers`]: mailers,
        "services.postmark.key": random(12),
      });
      const answers = check(
        pool("failover", ["smtp", "postmark"]),
        pool("roundrobin", ["smtp", "postmark"]),
        pool("failover", ["smtp", "log"]),
        { ...pool("failover", ["smtp", "postmark"]), "services.postmark.key": "replace-me" },
        pool("failover", []),
      );
      expect(answers.map(named)).toEqual([
        [],
        [],
        ["MAIL_MAILER"],
        ["POSTMARK_API_KEY"],
        ["MAIL_MAILER"],
      ]);
    });

    // A relay on the same machine (a local MTA) is reached without credentials; any other host
    // relaying unauthenticated mail is refused.
    it("accepts SMTP without credentials only to a relay on the same machine", () => {
      const relay = (host: string): Settings => ({
        ...sound(),
        "mail.mailers.smtp.host": host,
        "mail.mailers.smtp.username": null,
        "mail.mailers.smtp.password": null,
      });
      const answers = check(
        relay("127.0.0.1"),
        relay("localhost"),
        relay("::1"),
        relay("smtp.mail.test"),
      );
      expect(answers.map(named)).toEqual([[], [], [], ["MAIL_USERNAME", "MAIL_PASSWORD"]]);
    });

    it("refuses a placeholder Redis or Memcached password when the app uses them, but not none", () => {
      const redis = (setting: Settings): Settings => ({
        ...sound(),
        ...setting,
        "database.redis.default.password": "replace-me",
        "database.redis.cache.password": "replace-me",
      });
      const answers = check(
        redis({ "cache.default": "redis" }),
        redis({ "session.driver": "redis" }),
        redis({ "queue.default": "redis" }),
        redis({}),
        { ...sound(), "cache.default": "redis", "database.redis.default.password": null },
        {
          ...sound(),
          "cache.default": "memcached",
          "cache.stores.memcached.sasl": ["cms", "replace-me"],
        },
        { ...sound(), "cache.default": "memcached", "cache.stores.memcached.sasl": [null, null] },
      );
      expect(answers.map(named)).toEqual([
        ["REDIS_PASSWORD"],
        ["REDIS_PASSWORD"],
        ["REDIS_PASSWORD"],
        [],
        [],
        ["MEMCACHED_PASSWORD"],
        [],
      ]);
    });

    it("asks the keys of an S3 or Cloudinary disk the app stores files on", () => {
      const s3 = (setting: Settings): Settings => ({
        ...sound(),
        "filesystems.disks.s3.driver": "s3",
        "filesystems.disks.s3.key": "replace-me",
        "filesystems.disks.s3.secret": null,
        ...setting,
      });
      const cloudinary = (setting: Settings): Settings => ({
        ...sound(),
        "camis.upload.disk": "cloudinary",
        "camis.upload.disks.cloudinary.driver": "cloudinary",
        ...setting,
      });
      const answers = check(
        s3({ "filesystems.default": "s3" }),
        s3({ "camis.upload.disk": "s3" }),
        s3({}),
        s3({
          "filesystems.default": "s3",
          "filesystems.disks.s3.key": random(10),
          "filesystems.disks.s3.secret": random(20),
        }),
        cloudinary({}),
        cloudinary({
          "camis.upload.disks.cloudinary.key": random(10),
          "camis.upload.disks.cloudinary.secret": random(20),
        }),
        cloudinary({
          "camis.upload.disks.cloudinary.url": `cloudinary://${random(6)}:${random(12)}@cloud`,
        }),
        cloudinary({ "camis.upload.disks.cloudinary.url": "cloudinary://replace-me" }),
        // Neither key, the AWS SDK takes the host's credentials (an IAM role); one alone is a mistake.
        s3({ "filesystems.default": "s3", "filesystems.disks.s3.key": null }),
        s3({ "camis.upload.disk": "s3", "filesystems.disks.s3.key": "" }),
        s3({ "filesystems.default": "s3", "filesystems.disks.s3.key": random(10) }),
        s3({
          "filesystems.default": "s3",
          "filesystems.disks.s3.key": null,
          "filesystems.disks.s3.secret": random(20),
        }),
      );
      expect(answers.map(named)).toEqual([
        ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
        ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
        [],
        [],
        ["CLOUDINARY_KEY", "CLOUDINARY_SECRET"],
        [],
        [],
        ["CLOUDINARY_KEY", "CLOUDINARY_SECRET"],
        [],
        [],
        ["AWS_SECRET_ACCESS_KEY"],
        ["AWS_ACCESS_KEY_ID"],
      ]);
    });

    // An upload is served from the CMS's origin: a page or an SVG there could run script as the CMS.
    it("refuses uploads of any type, or of a type a browser runs, and accepts images or none", () => {
      const uploads = (types: string[] | null): Settings => ({
        ...sound(),
        "camis.upload.allowed_types": types,
      });
      const answers = check(
        uploads(null),
        uploads(["image/*"]),
        uploads(["*/*"]),
        uploads(["image/png", "TEXT/HTML"]),
        uploads(["application/xhtml+xml"]),
        uploads(["image/svg+xml"]),
        uploads(["text/*"]),
        uploads(["application/xml"]),
        uploads(["application/javascript"]),
        uploads(["image/png", "image/jpeg", "image/webp"]),
        uploads(["image/png", "application/pdf"]),
        uploads([]),
      );
      expect(answers.map(named)).toEqual([
        ...Array.from({ length: 9 }, () => ["CAMIS_UPLOAD_ALLOWED_TYPES"]),
        [],
        [],
        [],
      ]);
    });

    it("refuses a placeholder database password, but not none (a socket or sqlite needs none)", () => {
      const answers = check(
        { ...sound(), "database.connections.mysql.password": "replace-me" },
        { ...sound(), "database.connections.mysql.password": "" },
        {
          ...sound(),
          "database.default": "sqlite",
          "database.connections.sqlite.driver": "sqlite",
        },
      );
      expect(answers.map(named)).toEqual([["DB_PASSWORD"], [], []]);
    });

    it("refuses an admin session cookie that is not Secure, HttpOnly and SameSite", () => {
      const answers = check(
        { ...sound(), "session.secure": null },
        { ...sound(), "session.secure": false },
        { ...sound(), "session.http_only": false },
        { ...sound(), "session.same_site": "none" },
        { ...sound(), "session.same_site": null },
        { ...sound(), "session.same_site": "lax" },
        { ...sound(), "session.same_site": "Strict" },
        { ...sound(), "session.same_site": "LAX" },
      );
      expect(answers.map(named)).toEqual([
        ["SESSION_SECURE_COOKIE"],
        ["SESSION_SECURE_COOKIE"],
        ["SESSION_HTTP_ONLY"],
        ["SESSION_SAME_SITE"],
        ["SESSION_SAME_SITE"],
        [],
        [],
        [],
      ]);
    });

    it("names every problem at once, and never a value", () => {
      const secret = random(8);
      const [problems = []] = check({
        ...sound(),
        "app.debug": true,
        "app.key": `base64:${secret}`,
        "camis.admin_auth.secret": secret,
        "mail.mailers.smtp.password": "",
      });
      expect(named(problems)).toEqual([
        "APP_DEBUG",
        "APP_KEY",
        "ADMIN_JWT_SECRET",
        "MAIL_PASSWORD",
      ]);
      for (const problem of problems) expect(problem).not.toContain(secret);
    });

    it("refuses every secret .env.example holds, as it stands", () => {
      // The strapi-php section, as Laravel reads it: "true" and "false" are booleans.
      const text = readCmsText(".env.example");
      const section = text.slice(
        text.indexOf("# strapi-php"),
        text.indexOf("# Ingestion handlers"),
      );
      const env = new Map(
        section
          .split("\n")
          .filter((line) => /^[A-Z_]+=/.test(line))
          .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
      );
      const value = (name: string): string | boolean | null => {
        const raw = env.get(name);
        if (raw === undefined) return null;
        return raw === "true" ? true : raw === "false" ? false : raw;
      };
      const connection = String(value("DB_CONNECTION"));
      const fromExample: Settings = {
        "app.env": value("APP_ENV"),
        "app.debug": value("APP_DEBUG") ?? false,
        "app.cipher": "AES-256-CBC",
        "app.key": value("APP_KEY"),
        "camis.api_tokens.salt": value("API_TOKEN_SALT"),
        "camis.transfer_tokens.salt": value("TRANSFER_TOKEN_SALT"),
        "camis.admin_auth.secret": value("ADMIN_JWT_SECRET"),
        "mail.default": value("MAIL_MAILER"),
        "mail.mailers.smtp.host": value("MAIL_HOST") ?? "127.0.0.1",
        "mail.mailers.smtp.username": value("MAIL_USERNAME"),
        "mail.mailers.smtp.password": value("MAIL_PASSWORD"),
        "database.default": connection,
        [`database.connections.${connection}.driver`]: connection,
        [`database.connections.${connection}.password`]: value("DB_PASSWORD"),
        "session.secure": value("SESSION_SECURE_COOKIE"),
        "session.http_only": value("SESSION_HTTP_ONLY") ?? true,
        "session.same_site": value("SESSION_SAME_SITE") ?? "lax",
      };
      const secrets = [...env.keys()].filter((name) => /(KEY|PASSWORD|SALT|SECRET)$/.test(name));
      expect(secrets).toEqual(expect.arrayContaining(["APP_KEY", "DB_PASSWORD"]));
      const [problems = []] = check(fromExample);
      expect(named(problems)).toEqual(expect.arrayContaining(secrets));
      expect(named(problems)).not.toContain("APP_DEBUG");
    });
  },
);
