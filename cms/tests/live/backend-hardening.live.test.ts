import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { securityTxt } from "../../../apps/site/scripts/security-txt.ts";

// What a running strapi-php backend answers, header by header (pnpm contract:live, which boots the
// servers cms/scripts/live-backend.js describes): every kind of answer carries the whole header set
// of protected/app/Security/SecurityHeaders.php and nothing that names the software, a failure shows
// nothing internal, production refuses to serve with debug on, CORS answers only its own origin,
// sign-in past its rate answers 429 with Retry-After, and the admin's cookies are Secure, HttpOnly
// and SameSite=Strict. Skipped unless IDENTITY_LIVE_BACKEND names the description.

interface Server {
  readonly url: string;
}

interface Backend {
  readonly siteOrigin: string;
  /** Laravel's log, shared by every server. */
  readonly mailLog: string;
  readonly servers: Readonly<
    Record<
      "main" | "throttled" | "failing" | "unbootable" | "providerFails" | "misconfigured",
      Server
    >
  >;
}

const DESCRIPTION = process.env.IDENTITY_LIVE_BACKEND;
const backend: Backend | undefined =
  DESCRIPTION === undefined || DESCRIPTION === ""
    ? undefined
    : (JSON.parse(readFileSync(DESCRIPTION, "utf8")) as Backend);
const live = backend ?? ({ servers: {} } as Backend);

const POLICIES = {
  data: "default-src 'none'; frame-ancestors 'none'",
  page: "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
};

/** The headers every answer carries, with their values. */
const HARDENING = {
  "cache-control": "no-store, private",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy":
    "accelerometer=(), ambient-light-sensor=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=63072000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

/** What PHP's built-in server adds to every answer. */
const TRANSPORT = ["connection", "date", "host"];

interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: string;
}

const ask = async (server: Server, path: string, init: RequestInit = {}): Promise<Answer> => {
  const response = await fetch(`${server.url}${path}`, { redirect: "manual", ...init });
  return { status: response.status, headers: response.headers, body: await response.text() };
};

/**
 * The answer's whole header set: the hardening headers with their values, the policy of its kind,
 * and no header beyond those, the transport's and `extra`, so nothing like X-Powered-By slips in.
 * An answer the app's CORS saw (every path, config/cors.php) varies by the caller's origin; one
 * refused or failed before it ran (`throughCors` false) does not.
 */
const expectHardened = (
  answer: Answer,
  kind: keyof typeof POLICIES,
  extra: readonly string[] = [],
  throughCors = true,
): void => {
  const names = [...new Set(answer.headers.keys())].sort();
  expect(names).toEqual(
    [
      ...new Set([
        ...Object.keys(HARDENING),
        "content-security-policy",
        "content-type",
        ...TRANSPORT,
        ...extra,
        ...(throughCors ? ["vary"] : []),
      ]),
    ].sort(),
  );
  if (throughCors) {
    expect(answer.headers.get("vary")?.toLowerCase().split(/,\s*/)).toContain("origin");
  }
  for (const [name, value] of Object.entries(HARDENING)) {
    expect(answer.headers.get(name), name).toBe(value);
  }
  expect(answer.headers.get("content-security-policy")).toBe(POLICIES[kind]);
};

/** Words of a stack trace, a query, a file or the software, none of which an answer may hold. */
const INTERNALS =
  /exception|stack ?trace|#\d+ \/|\/vendor\/|\.php\b|SQLSTATE|select .* from|sqlite|illuminate|symfony\\|laravel|PHP\/\d/i;

/** The versions of PHP and Laravel the servers run, read where they run. */
const versions = (): string[] => {
  const php = spawnSync("php", ["-r", "echo PHP_VERSION;"], { encoding: "utf8" }).stdout;
  // The mail log is the app's storage/logs/laravel.log.
  const app = dirname(dirname(dirname(live.mailLog)));
  const framework = readFileSync(
    join(
      app,
      "vendor",
      "laravel",
      "framework",
      "src",
      "Illuminate",
      "Foundation",
      "Application.php",
    ),
    "utf8",
  );
  const laravel = /const VERSION = '([^']+)'/.exec(framework)?.[1];
  if (php === "" || laravel === undefined) throw new Error("the servers' versions are unknown");
  return [php, laravel];
};

const expectNothingInternal = (answer: Answer): void => {
  expect(INTERNALS.exec(answer.body)?.[0]).toBeUndefined();
  for (const version of versions()) expect(answer.body).not.toContain(version);
  expect(answer.body).not.toContain(dirname(dirname(dirname(live.mailLog))));
};

const json = { "Content-Type": "application/json", Accept: "application/json" };

describe.skipIf(backend === undefined)(
  `a running strapi-php backend's answers${backend === undefined ? " (skipped: run pnpm contract:live, or set IDENTITY_LIVE_BACKEND)" : ""}`,
  () => {
    const main = () => live.servers.main;

    it("a content list, to the site: the API's headers and CORS for the site's origin", async () => {
      const answer = await ask(main(), "/api/pages", { headers: { Origin: live.siteOrigin } });
      expect(answer.status).toBe(200);
      expectHardened(answer, "data", [
        "access-control-allow-credentials",
        "access-control-allow-origin",
        "access-control-expose-headers",
      ]);
      expect(answer.headers.get("access-control-allow-origin")).toBe(live.siteOrigin);
    });

    it.each([
      { name: "a content list, outside a browser", status: 200, path: "/api/pages", init: {} },
      {
        name: "a bad token",
        status: 401,
        path: "/api/users/me",
        init: { headers: { Authorization: "Bearer not-a-token" } },
      },
      { name: "no session", status: 403, path: "/api/properties", init: {} },
      {
        name: "an API route that does not exist",
        status: 404,
        path: "/api/no-such-route",
        init: {},
      },
      {
        name: "a malformed body",
        status: 400,
        path: "/api/auth/local",
        init: { method: "POST", headers: json, body: '{"identifier":' },
      },
      {
        name: "a body that fails validation",
        status: 400,
        path: "/api/auth/local",
        init: { method: "POST", headers: json, body: "{}" },
      },
    ])("$name: $status with the API's headers", async ({ status, path, init }) => {
      const answer = await ask(main(), path, init);
      expect(answer.status).toBe(status);
      expectHardened(answer, "data");
      expectNothingInternal(answer);
    });

    // A beacon is a no-cors request: Cross-Origin-Resource-Policy, not CORS, decides whether the
    // page that sent it is told of a blocked answer, so the endpoint's answers are open to any origin.
    it("the ingestion endpoint, to a beacon: open to any origin, with the headers", async () => {
      const answer = await ask(main(), "/api/ingest/events", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8", Origin: "https://tracked.example" },
        body: '{"v":',
      });
      expect(answer.status).toBe(400);
      expect(answer.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
      expect(answer.headers.get("access-control-allow-origin")).toBe("*");
      for (const [name, value] of Object.entries(HARDENING)) {
        if (name !== "cross-origin-resource-policy")
          expect(answer.headers.get(name), name).toBe(value);
      }
      expect(answer.headers.get("x-powered-by")).toBeNull();
    });

    it("a method the route does not take: 405, its page framed by nothing", async () => {
      const answer = await ask(main(), "/api/pages", { method: "DELETE" });
      expect(answer.status).toBe(405);
      expectHardened(answer, "page", ["allow"]);
      expectNothingInternal(answer);
    });

    it("the host's root: no framework page, only 404", async () => {
      const answer = await ask(main(), "/");
      expect(answer.status).toBe(404);
      expectHardened(answer, "page");
      expectNothingInternal(answer);
    });

    it("a token's answer is never stored", async () => {
      const name = `hardening-${randomBytes(5).toString("hex")}`;
      const answer = await ask(main(), "/api/auth/local/register", {
        method: "POST",
        headers: json,
        body: JSON.stringify({
          username: name,
          email: `${name}@example.test`,
          password: "correct horse battery staple",
        }),
      });
      expect(answer.status).toBe(200);
      expect(Object.keys(JSON.parse(answer.body) as object)).toContain("jwt");
      expectHardened(answer, "data");
    });

    // Anyone may register, and an account may upload: an upload is stored under its own name's
    // extension, which decides how a server sends it, so PNG bytes named as a page, an include, an
    // SVG or nothing are refused rather than kept to be sent as a page on the CMS's origin.
    it("an upload named as anything but its kind is refused; one named as its kind is served as an image", async () => {
      const name = `uploader-${randomBytes(5).toString("hex")}`;
      const registered = await ask(main(), "/api/auth/local/register", {
        method: "POST",
        headers: json,
        body: JSON.stringify({
          username: name,
          email: `${name}@example.test`,
          password: "correct horse battery staple",
        }),
      });
      expect(registered.status).toBe(200);
      const { jwt } = JSON.parse(registered.body) as { jwt: string };
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      );
      const upload = (bytes: Buffer, fileName: string): Promise<Answer> => {
        const form = new FormData();
        form.append("files", new Blob([new Uint8Array(bytes)], { type: "image/png" }), fileName);
        return ask(main(), "/api/upload", {
          method: "POST",
          headers: { Authorization: `Bearer ${jwt}`, Accept: "application/json" },
          body: form,
        });
      };
      const page = Buffer.concat([png, Buffer.from("<script>alert(document.domain)</script>")]);
      for (const fileName of ["s.html", "s.inc", "s.svg", "s", "s.jpg"]) {
        const refused = await upload(page, fileName);
        expect([fileName, refused.status]).toEqual([fileName, 400]);
        expect(refused.body).not.toContain("/uploads/");
        expectHardened(refused, "data");
      }

      const stored = await upload(png, "photo.png");
      expect(stored.status).toBe(201);
      const [{ url }] = JSON.parse(stored.body) as [{ url: string }];
      expect(url).toMatch(/^\/uploads\/[^/]+\.png$/);
      const served = await ask(main(), url);
      expect(served.status).toBe(200);
      expect(served.headers.get("content-type")).toBe("image/png");
    });

    it("the admin, signed out: a redirect to its sign-in, with a strict session cookie", async () => {
      const answer = await ask(main(), "/admin");
      expect(answer.status).toBe(302);
      expect(answer.headers.get("location")).toBe(`${main().url}/admin/login`);
      expectHardened(answer, "page", ["location", "set-cookie"]);
    });

    it("the admin's sign-in page: framed by nothing, its cookies Secure and SameSite=Strict, the session's HttpOnly", async () => {
      const answer = await ask(main(), "/admin/login");
      expect(answer.status).toBe(200);
      expectHardened(answer, "page", ["expires", "pragma", "set-cookie"]);
      const cookies = answer.headers.getSetCookie().map((cookie) => {
        const [pair = "", ...attributes] = cookie.split(";").map((part) => part.trim());
        return {
          name: pair.slice(0, pair.indexOf("=")),
          flags: attributes
            .map((attribute) => attribute.toLowerCase())
            .filter((attribute) => !/^(expires|max-age)=/.test(attribute))
            .sort(),
        };
      });
      expect(cookies).toEqual([
        { name: "XSRF-TOKEN", flags: ["path=/", "samesite=strict", "secure"] },
        {
          name: "identgineer-cms-session",
          flags: ["httponly", "path=/", "samesite=strict", "secure"],
        },
      ]);
    });

    it("security.txt: the site's, with the API host's own address", async () => {
      const answer = await ask(main(), "/.well-known/security.txt");
      expect(answer.status).toBe(200);
      expect(answer.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(answer.body).toBe(securityTxt(new URL(`${main().url}/`)));
      expectHardened(answer, "data");
    });

    it("a preflight from an origin CORS does not list: no allow header of any kind", async () => {
      const answer = await ask(main(), "/api/auth/local", {
        method: "OPTIONS",
        headers: {
          Origin: "https://evil.example",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      });
      expect(answer.status).toBe(204);
      expectHardened(answer, "data", ["vary"]);
      expect(
        [...answer.headers.keys()].filter((name) => name.startsWith("access-control-")),
      ).toEqual([]);
    });

    it("sign-in past its rate: 429 with Retry-After and the headers", async () => {
      const server = live.servers.throttled;
      const identifier = `guess-${randomBytes(5).toString("hex")}@example.test`;
      const signIn = () =>
        ask(server, "/api/auth/local", {
          method: "POST",
          headers: json,
          body: JSON.stringify({ identifier, password: "not the password" }),
        });
      let answer = await signIn();
      for (let attempt = 0; attempt < 10 && answer.status !== 429; attempt += 1) {
        answer = await signIn();
      }
      expect(answer.status).toBe(429);
      expect(Number(answer.headers.get("retry-after"))).toBeGreaterThan(0);
      expectHardened(answer, "data", ["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining"]);
      expect((JSON.parse(answer.body) as { error: { name: string } }).error.name).toBe(
        "RateLimitError",
      );
    });

    it("a database that fails: the API answers camis' 400, the admin a bare 500, neither showing it", async () => {
      const server = live.servers.failing;
      const api = await ask(server, "/api/pages");
      expect(api.status).toBe(400);
      expectHardened(api, "data");
      expectNothingInternal(api);
      const admin = await ask(server, "/admin/login");
      expect(admin.status).toBe(500);
      expectHardened(admin, "page");
      expectNothingInternal(admin);
    });

    it.each(["/up", "/api/pages", "/admin/login"])(
      "an app that fails while it boots, debug on, answers %s with a bare 500 and the headers",
      async (path) => {
        const answer = await ask(live.servers.unbootable, path);
        expect(answer.status).toBe(500);
        expectHardened(answer, "page", [], false);
        expectNothingInternal(answer);
      },
    );

    // Before the protected provider registers, as a package's may fail: debug is already off
    // (protected/config/app.php, and camis' CamisBootstrap) and the headers are the protected
    // SecurityHeaders', which the front controller (protected/public/index.php) listens with as soon
    // as the app exists: an error page's, as for an app that fails while it boots, with no-store.
    it.each(["/up", "/api/pages", "/admin/login"])(
      "an app whose provider fails to register, debug on, answers %s with a bare 500 and the headers",
      async (path) => {
        const answer = await ask(live.servers.providerFails, path);
        expect(answer.status).toBe(500);
        const names = [...new Set(answer.headers.keys())].sort();
        expect(names).toEqual(
          [
            ...Object.keys(HARDENING),
            "content-security-policy",
            "content-type",
            ...TRANSPORT,
          ].sort(),
        );
        for (const [name, value] of Object.entries(HARDENING)) {
          if (name !== "cache-control") expect(answer.headers.get(name), name).toBe(value);
        }
        expect(
          answer.headers
            .get("cache-control")
            ?.split(",")
            .map((directive) => directive.trim()),
        ).toContain("no-store");
        expect(answer.headers.get("content-security-policy")).toBe(POLICIES.page);
        expectNothingInternal(answer);
        expect(answer.body).not.toContain("failed while registering");
      },
    );

    it.each(["/up", "/api/pages", "/admin/login", "/.well-known/security.txt"])(
      "production with debug on and a placeholder salt refuses %s with a plain 503",
      async (path) => {
        const answer = await ask(live.servers.misconfigured, path);
        expect([answer.status, answer.body]).toEqual([503, "Service Unavailable"]);
        expect(answer.headers.get("content-type")).toBe("text/plain; charset=utf-8");
        expectHardened(answer, "data", [], false);
      },
    );

    it("logs the settings it refuses for once however many requests it refuses, and never their values", async () => {
      for (let request = 0; request < 5; request += 1) {
        expect((await ask(live.servers.misconfigured, "/api/pages")).status).toBe(503);
      }
      const log = readFileSync(live.mailLog, "utf8");
      // The misconfigured server's line: the only one with its placeholder salt.
      const lines = log
        .split("\n")
        .filter(
          (line) => line.includes("Refusing every request") && line.includes("API_TOKEN_SALT"),
        );
      expect(lines).toHaveLength(1);
      for (const line of lines) expect(line).toContain("APP_DEBUG");
      expect(log).not.toContain("replace-with-random-salt");
    });
  },
);
