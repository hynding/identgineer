import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CmsPropertyError,
  createCmsPropertyManager,
  MAX_PROPERTIES_PER_ACCOUNT,
  type CmsDashboardFetch,
  type CmsPropertyErrorCode,
  type CmsPropertyManager,
} from "../../../tracking/src/dashboard.ts";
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

// The property manager of @identgineer/tracking/dashboard against strapi-php, sending with the
// identity SDK's authorizedFetch as the properties page does. The owner creates, renames, reads
// the key of and removes a property, events and all; another account and a guest do none of it, and the key
// travels only in the answers to a create and to the deliberate read.

const backend = liveBackend ?? ({} as LiveBackend);
const main = (): LiveServer => backend.servers.main;

interface User {
  readonly manager: CmsPropertyManager;
  /** The text of every answer this user's manager was given. */
  readonly answers: { readonly method: string; readonly text: string }[];
}

const recording =
  (fetch: CmsDashboardFetch, answers: User["answers"]): CmsDashboardFetch =>
  async (input, init) => {
    const response = await fetch(input, init);
    answers.push({ method: init.method ?? "GET", text: await response.clone().text() });
    return response;
  };

const signedInUser = async (label: string): Promise<User> => {
  const account = freshAccount(label);
  expect((await post(main(), "/api/auth/local/register", account)).status).toBe(200);
  const tab = openTab(main(), createBrowser(backend));
  await tab.signIn({ identifier: account.email, password: account.password });
  const answers: User["answers"] = [];
  const manager = createCmsPropertyManager({
    baseUrl: main().url,
    fetch: recording(tab.authorizedFetch, answers),
  });
  return { manager, answers };
};

const codeOf = async (promise: Promise<unknown>): Promise<CmsPropertyErrorCode> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CmsPropertyError) return error.code;
    throw error;
  }
  throw new Error("expected a rejection");
};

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
  `the CMS property manager against strapi-php ${liveBackend === undefined ? SKIP_NOTE : ""}`,
  () => {
    let alice: User;
    let mallory: User;

    beforeAll(async () => {
      alice = await signedInUser("properties-alice");
      mallory = await signedInUser("properties-mallory");
    });

    it("creates, renames, reads the key of and removes the owner's property", async () => {
      const { property, ingestKey } = await alice.manager.createProperty({
        name: "Alice's shop",
        domain: "shop.alice.example",
      });
      expect(property).toEqual({
        id: property.id,
        name: "Alice's shop",
        origin: "https://shop.alice.example",
      });
      expect(ingestKey).toMatch(/^pk_[A-Za-z0-9]{32,61}$/);
      expect(await alice.manager.renameProperty(property.id, "Alice's store")).toEqual({
        ...property,
        name: "Alice's store",
      });
      expect(await alice.manager.revealIngestKey(property.id)).toBe(ingestKey);
      await alice.manager.removeProperty(property.id);
      expect(await codeOf(alice.manager.revealIngestKey(property.id))).toBe("not-found");
    });

    it("removes a property with its events, counted first, and lets no one else remove them", async () => {
      const { property, ingestKey } = await alice.manager.createProperty({
        name: "Tracked",
        domain: "tracked.alice.example",
      });
      expect(await trackPageView(main(), ingestKey, "tracked.alice.example")).toContain(202);
      expect(await alice.manager.countEvents(property.id)).toBe(1);
      // Another account counts none of them and removes nothing.
      expect(await mallory.manager.countEvents(property.id)).toBe(0);
      expect(await codeOf(mallory.manager.removeProperty(property.id))).toBe("not-found");
      expect(await alice.manager.countEvents(property.id)).toBe(1);

      await alice.manager.removeProperty(property.id);
      expect(await codeOf(alice.manager.revealIngestKey(property.id))).toBe("not-found");
      expect(await trackPageView(main(), ingestKey, "tracked.alice.example")).toContain(404);
    });

    it("gives the key only in the answers to a create and to the deliberate read", async () => {
      alice.answers.length = 0;
      const { property, ingestKey } = await alice.manager.createProperty({
        name: "Keyed",
        domain: "keyed.alice.example",
      });
      await alice.manager.renameProperty(property.id, "Keyed, renamed");
      await alice.manager.revealIngestKey(property.id);
      expect(alice.answers.map(({ method, text }) => [method, text.includes(ingestKey)])).toEqual([
        ["POST", true],
        ["PUT", false],
        ["GET", true],
      ]);
    });

    it("lets another account read, rename, remove and read the key of nothing", async () => {
      const { property, ingestKey } = await alice.manager.createProperty({
        name: "Not Mallory's",
        domain: "kept.alice.example",
      });
      mallory.answers.length = 0;
      expect(await codeOf(mallory.manager.renameProperty(property.id, "Mallory's now"))).toBe(
        "not-found",
      );
      expect(await codeOf(mallory.manager.revealIngestKey(property.id))).toBe("not-found");
      expect(await codeOf(mallory.manager.removeProperty(property.id))).toBe("not-found");
      expect(mallory.answers.some(({ text }) => text.includes(ingestKey))).toBe(false);
      expect(await alice.manager.revealIngestKey(property.id)).toBe(ingestKey);
      expect(await alice.manager.renameProperty(property.id, "Not Mallory's")).toMatchObject({
        name: "Not Mallory's",
      });
    });

    it("lets a guest do none of it", async () => {
      const { property, ingestKey } = await alice.manager.createProperty({
        name: "Guarded",
        domain: "guarded.alice.example",
      });
      const guest = createCmsPropertyManager({ baseUrl: main().url, fetch: globalThis.fetch });
      expect(await codeOf(guest.createProperty({ name: "Guest's", domain: "guest.example" }))).toBe(
        "unavailable",
      );
      expect(await codeOf(guest.renameProperty(property.id, "Guest's"))).toBe("not-found");
      expect(await codeOf(guest.revealIngestKey(property.id))).toBe("not-found");
      expect(await codeOf(guest.removeProperty(property.id))).toBe("not-found");
      expect(await alice.manager.revealIngestKey(property.id)).toBe(ingestKey);
    });

    it("holds an account to its limit, and frees a place when one is removed", async () => {
      const bounded = await signedInUser("properties-bounded");
      const ids: string[] = [];
      for (let index = 0; index < MAX_PROPERTIES_PER_ACCOUNT; index += 1) {
        const created = await bounded.manager.createProperty({
          name: `Site ${String(index)}`,
          domain: `site${String(index)}.bounded.example`,
        });
        ids.push(created.property.id);
      }
      expect(
        await codeOf(
          bounded.manager.createProperty({ name: "One more", domain: "more.bounded.example" }),
        ),
      ).toBe("limit-reached");
      // Another account is not held by it.
      await mallory.manager.createProperty({ name: "Mallory's", domain: "mallory.example" });
      await bounded.manager.removeProperty(ids[0] ?? "");
      await bounded.manager.createProperty({
        name: "In its place",
        domain: "again.bounded.example",
      });
    });
  },
);
