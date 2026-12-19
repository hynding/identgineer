import { createTracker } from "../../../tracking/src/index.ts";
import { createFakePage, createMemoryStorage } from "../../../tracking/src/testing/index.ts";
import { createBrowserFetch } from "./browser-fetch.ts";
import { createCookieJar } from "./cookie-jar.ts";
import type { LiveServer } from "./live-backend.ts";

/**
 * Sends one page view with `ingestKey` from a page on `domain`'s https origin, through the tracker
 * and a browser's preflight, as a site would; resolves with the answers' statuses.
 */
export const trackPageView = async (
  server: LiveServer,
  ingestKey: string,
  domain: string,
): Promise<number[]> => {
  const site = `https://${domain}`;
  const browser = createBrowserFetch({ jar: createCookieJar(), pageOrigin: site });
  const tracker = createTracker({
    endpoint: `${server.url}/api/ingest/events`,
    writeKey: ingestKey,
    events: {},
    fetch: browser.fetch,
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
    crossTab: null,
    page: createFakePage({ href: `${site}/` }),
  });
  tracker.consent.grant();
  tracker.page();
  await tracker.flush();
  tracker.dispose();
  return browser.sent.map((request) => request.status);
};
