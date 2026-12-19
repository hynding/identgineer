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
// afterwards. A property with events is the exception camis' missing onDelete leaves (cms/README.md,
// "Capability gaps"), so the property here has none.

const backend = liveBackend ?? ({} as LiveBackend);
const main = (): LiveServer => backend.servers.main;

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

    // camis states no onDelete for an event's property (Strapi cannot apply one), so strapi-php's
    // foreign key refuses the transaction: nothing is deleted, and the refusal is not taken for a
    // wrong password.
    it("keeps an account whose property has received events, and does not call it a wrong password", async () => {
      const account = freshAccount("held");
      expect((await post(main(), "/api/auth/local/register", account)).status).toBe(200);
      const tab = openTab(main(), createBrowser(backend));
      await tab.signIn({ identifier: account.email, password: account.password });
      const manager = createCmsPropertyManager({ baseUrl: main().url, fetch: tab.authorizedFetch });
      const { property, ingestKey } = await manager.createProperty({
        name: "Has events",
        domain: "events.example",
      });
      const site = "https://events.example";
      const browser = createBrowserFetch({ jar: createCookieJar(), pageOrigin: site });
      const tracker = createTracker({
        endpoint: `${main().url}/api/ingest/events`,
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
      expect(browser.sent.map((request) => request.status)).toContain(202);

      const refused = await tab
        .deleteAccount({ password: account.password })
        .catch((error: unknown) => error);
      expect(refused).toMatchObject({ code: "validation" });
      expect(tab.getState().status).toBe("signed-in");
      expect(await manager.revealIngestKey(property.id)).toBe(ingestKey);
    });
  },
);
