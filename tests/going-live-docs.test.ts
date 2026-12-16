import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STRICT_TRANSPORT_SECURITY } from "../apps/site/scripts/security-headers.ts";
import {
  PLACEHOLDER_SECURITY_CONTACT,
  SECURITY_TXT_EXPIRES,
} from "../apps/site/scripts/security-txt.ts";
import { PLACEHOLDER_SITE_URL } from "../apps/site/scripts/site-url.ts";

const PAGE = new URL("../docs/GOING-LIVE.md", import.meta.url);

// Every placeholder the build uses is listed in one place, with what to do before going live.
describe("the going-live notes", () => {
  const text = existsSync(PAGE) ? readFileSync(PAGE, "utf8") : "";

  it.each([
    ["the site's address", PLACEHOLDER_SITE_URL, "IDG_SITE_URL"],
    ["the security contact", PLACEHOLDER_SECURITY_CONTACT, "PLACEHOLDER_SECURITY_CONTACT"],
    ["security.txt's expiry", SECURITY_TXT_EXPIRES, "SECURITY_TXT_EXPIRES"],
    ["Strict Transport Security", STRICT_TRANSPORT_SECURITY, "STRICT_TRANSPORT_SECURITY"],
  ])("name %s, its value and where it is set", (_name, value, setting) => {
    const row = text.split("\n").find((line) => line.includes(`\`${value}\``));
    expect(row, value).toBeDefined();
    expect(row).toContain(`\`${setting}\``);
  });

  it("say which test holds the security contact to a placeholder, so replacing it changes both", () => {
    const row = text
      .split("\n")
      .find((line) => line.includes(`\`${PLACEHOLDER_SECURITY_CONTACT}\``));
    expect(row).toContain("`apps/site/scripts/security-txt.test.ts`");
  });

  it("name what only the host's own settings decide, and the folders the site cannot be served from", () => {
    for (const phrase of [
      "`UseCanonicalName Off`",
      "`TraceEnable Off`",
      "a subfolder",
      "`~user`",
    ]) {
      expect(text).toContain(phrase);
    }
  });

  it("say what a page keeps, and what it loses, on a host that drops the site's headers", () => {
    for (const phrase of [
      '`<meta http-equiv="Content-Security-Policy">`',
      "`frame-ancestors`",
      "`Integrity-Policy`",
      "`Access-Control-Allow-Origin`",
    ]) {
      expect(text).toContain(phrase);
    }
  });

  it("say that a chunk's name is a digest of its bytes, which a host must serve as built", () => {
    expect(text).toContain("`apps/site/scripts/content-names.ts`");
    expect(text).toContain("`apps/site/scripts/subresource-integrity.ts`");
  });

  it("name every module and override the generated .htaccess needs", () => {
    for (const name of [
      "mod_headers",
      "mod_rewrite",
      "mod_mime",
      "mod_dir",
      "FileInfo",
      "AuthConfig",
      "Indexes",
      "FollowSymLinks",
    ]) {
      expect(text).toContain(`\`${name}\``);
    }
  });
});

// The backend (strapi-php on shared hosting) goes live from cms/.env.example: every setting there
// that holds a placeholder is named in the backend section, with what the host must provide.
describe("the going-live notes for the backend", () => {
  const text = existsSync(PAGE) ? readFileSync(PAGE, "utf8") : "";
  const start = text.indexOf("## The backend");
  const section = start === -1 ? "" : text.slice(start);
  const example = readFileSync(new URL("../cms/.env.example", import.meta.url), "utf8");
  const strapiPhp = example.slice(
    example.indexOf("# strapi-php"),
    example.indexOf("# Ingestion handlers"),
  );
  const placeholders = strapiPhp
    .split("\n")
    .filter((line) => /^[A-Z_]+=(replace-|$|.*example\.com)/.test(line))
    .map((line) => line.slice(0, line.indexOf("=")));

  it("has a section of its own", () => {
    expect(start).toBeGreaterThan(-1);
  });

  it("finds the placeholders of cms/.env.example", () => {
    expect(placeholders).toEqual(
      expect.arrayContaining([
        "APP_KEY",
        "APP_URL",
        "DB_PASSWORD",
        "MAIL_PASSWORD",
        "API_TOKEN_SALT",
      ]),
    );
  });

  it("names every placeholder of cms/.env.example", () => {
    for (const name of placeholders) expect(section, name).toContain(`\`${name}\``);
  });

  it("names what the host must provide and decide, and where the headers come from", () => {
    for (const phrase of [
      "`APP_DEBUG`",
      "`trustProxies`",
      "`max-age=63072000`",
      "`AllowOverride`",
      "`expose_php`",
      "`ServerTokens`",
      "`/.env`",
      "`SESSION_SAME_SITE`",
      "`protected/config/security-txt.php`",
      "`App\\Security\\SecurityHeaders`",
      "`cms/protected/public/.htaccess`",
      "`php artisan schedule:run`",
    ]) {
      expect(section, phrase).toContain(phrase);
    }
  });
});
