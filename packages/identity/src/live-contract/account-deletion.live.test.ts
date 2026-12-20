import { afterAll, describe, expect, it } from "vitest";
import { createCmsPropertyManager } from "../../../tracking/src/dashboard.ts";
import { createTracker } from "../../../tracking/src/index.ts";
import { createFakePage, createMemoryStorage } from "../../../tracking/src/testing/index.ts";
import { createBrowserFetch } from "./browser-fetch.ts";
import { createCookieJar } from "./cookie-jar.ts";

import {
  createBrowser,
  disposeTabs,
  freshAccount,
  liveBackend,
  openTab,
  post,
  SKIP_NOTE,
  type LiveBackend,
  type LiveServer,
} from "./live-backend.ts";

// deleteAccount against strapi-php (camis' DELETE /api/users/me): the password is needed, the
// account's own content, sessions and refresh cookie go with it, and its password signs nothing in
// afterwards. Its properties go with it, and their events and consent records with them
// (cms/camis.json's onDelete), but no other account's.

const backend = liveBackend ?? ({} as LiveBackend);
const main = (): LiveServer => backend.servers.main;

/**
 * Sends one page view with `ingestKey` from a page on `domain`'s https origin, through the tracker
 * and a browser's preflight, as a site would; resolves with the answers' statuses.
 */
const trackPageView = async (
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

afterAll(disposeTabs);

describe.skipIf(liveBackend === undefined)(
  `deleting an account against strapi-php ${liveBackend === undefined ? SKIP_NOTE : ""}`,
  () => {
    it("deletes the account with its password, its properties and sessions with it", async () => {
      const account = freshAccount("deleted");
      expect((await post(main(), "/api/auth/local/register", account)).status).toBe(200);
      const browser = createBrowser(backend);
      const tab = openTab(main(), browser);
      const other = openTab(main(), createBrowser(backend));
      await tab.signIn({ identifier: account.email, password: account.password });
      await other.signIn({ identifier: account.email, password: account.password });
      const manager = createCmsPropertyManager({ baseUrl: main().url, fetch: tab.authorizedFetch });
      const { property } = await manager.createProperty({
        name: "Goes with it",
        domain: "gone.example",
      });

      await expect(tab.deleteAccount({ password: "not the password" })).rejects.toMatchObject({
        code: "invalid-credentials",
      });
      expect(tab.getState().status).toBe("signed-in");
      expect(await manager.revealIngestKey(property.id)).toMatch(/^pk_/);

      await tab.deleteAccount({ password: account.password });
      expect(tab.getState()).toEqual({ status: "signed-out", reason: "user" });
      // The other device's session is gone too: its next request finds no account.
      await expect(other.currentUser()).rejects.toMatchObject({ code: "unauthorized" });
      const again = openTab(main(), createBrowser(backend));
      await expect(
        again.signIn({ identifier: account.email, password: account.password }),
      ).rejects.toMatchObject({ code: "invalid-credentials" });
      // The refresh cookie restores nothing.
      const restored = openTab(main(), browser);
      expect(await restored.restore()).toMatchObject({ status: "signed-out" });
    });

    it("deletes an account whose property has received events, with them, and no other account's", async () => {
      const account = freshAccount("with-events");
      expect((await post(main(), "/api/auth/local/register", account)).status).toBe(200);
      const tab = openTab(main(), createBrowser(backend));
      await tab.signIn({ identifier: account.email, password: account.password });
      const manager = createCmsPropertyManager({ baseUrl: main().url, fetch: tab.authorizedFetch });
      const { property, ingestKey } = await manager.createProperty({
        name: "Has events",
        domain: "events.example",
      });
      expect(await trackPageView(main(), ingestKey, "events.example")).toContain(202);
      expect(await manager.countEvents(property.id)).toBe(1);

      const other = freshAccount("keeps-events");
      expect((await post(main(), "/api/auth/local/register", other)).status).toBe(200);
      const otherTab = openTab(main(), createBrowser(backend));
      await otherTab.signIn({ identifier: other.email, password: other.password });
      const others = createCmsPropertyManager({
        baseUrl: main().url,
        fetch: otherTab.authorizedFetch,
      });
      const kept = await others.createProperty({ name: "Kept", domain: "kept.example" });
      expect(await trackPageView(main(), kept.ingestKey, "kept.example")).toContain(202);

      // The property's events, which its foreign key would refuse to leave, go with the account.
      await tab.deleteAccount({ password: account.password });
      expect(tab.getState()).toEqual({ status: "signed-out", reason: "user" });
      expect(await trackPageView(main(), ingestKey, "events.example")).toContain(404);
      expect(await others.countEvents(kept.property.id)).toBe(1);
    });
  },
);
