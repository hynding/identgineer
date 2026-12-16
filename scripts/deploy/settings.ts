// What the deploy reads from its environment, and the placeholder that stands for each setting
// until the maintainer sets it (docs/DEPLOY.md, "Going live"). While any setting is a placeholder
// the deploy runs only as a dry run: a live run is refused before anything connects.
import { PLACEHOLDER_SITE_URL } from "../../apps/site/scripts/site-url.ts";

export const SETTING_NAMES = [
  "DEPLOY_HOST",
  "DEPLOY_PORT",
  "DEPLOY_USER",
  "DEPLOY_KNOWN_HOSTS",
  "DEPLOY_SSH_KEY",
  "DEPLOY_SITE_URL",
  "DEPLOY_BACKEND_URL",
] as const;

export type SettingName = (typeof SETTING_NAMES)[number];

/** Plain words, never shaped like a host, a key or a secret, so none can be mistaken for one. */
export const PLACEHOLDERS: Readonly<Record<Exclude<SettingName, "DEPLOY_PORT">, string>> = {
  DEPLOY_HOST: "REPLACE_ME_DEPLOY_HOST",
  DEPLOY_USER: "REPLACE_ME_DEPLOY_USER",
  DEPLOY_KNOWN_HOSTS: "REPLACE_ME_DEPLOY_KNOWN_HOSTS",
  DEPLOY_SSH_KEY: "REPLACE_ME_DEPLOY_SSH_KEY",
  // The site's own placeholder (docs/GOING-LIVE.md): the site is built with this address until then.
  DEPLOY_SITE_URL: PLACEHOLDER_SITE_URL,
  DEPLOY_BACKEND_URL: "https://replace-me-backend-host.invalid/",
};

export const DEFAULT_PORT = "22";

/** How many releases are kept on the server besides the current and the previous one. */
export const KEEP_RELEASES = 5;

/** How long a health check keeps asking before it fails. */
export const HEALTH = { attempts: 10, delayMs: 3_000, timeoutMs: 10_000 } as const;

/**
 * How many times the backend's health route is asked, 3 seconds apart: under PHP-FPM or LiteSpeed,
 * PHP's realpath cache (120 seconds by default) and OPcache can keep running the old release's code
 * for a while after the switch, so the check waits until the new release's code answers.
 */
export const BACKEND_HEALTH_ATTEMPTS = 50;

/** The backend's health route (camis' generated routes/api.php): 204 with no body when it serves. */
export const BACKEND_HEALTH_PATH = "api/_health";

/**
 * The header the health route names the answering release's folder in
 * (cms/protected/app/Deploy/ReleaseHeader.php).
 */
export const RELEASE_HEADER = "Identgineer-Release";

/** The file the gate writes into each site release as it seals it, naming the release. */
export const SITE_RELEASE_FILE = "release-id.txt";

/**
 * What the backend's health route must answer with: the headers every answer of strapi-php carries
 * and the policy of an answer that is not a page (cms/protected/app/Security/SecurityHeaders.php).
 */
export const BACKEND_HEALTH_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=63072000",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

/**
 * What every backend release shares, kept outside it in `backend/shared` and linked into each, so
 * the settings, the logs, the sessions and every upload survive a deploy and a rollback.
 */
export const SHARED_PATHS = [".env", "storage", "public/uploads"] as const;
