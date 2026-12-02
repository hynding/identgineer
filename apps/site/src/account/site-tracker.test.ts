import { createTracker } from "@identgineer/tracking";
import {
  createFakeCollector,
  createFakePage,
  createMemoryStorage,
} from "@identgineer/tracking/testing";
import { describe, expect, it } from "vitest";
import { SITE_TRACKER_OPTIONS, pageTracker, siteTrackerOptions } from "./site-tracker";

const BACKEND = { baseUrl: "https://cms.example.com/cms/", origin: "https://cms.example.com" };
const KEY = "pk_0123456789abcdefghijklmnopqrstuvwxyzABCD";

describe("the site's own tracker", () => {
  it("is none without the ingest key of a property, so the site never tracks itself unasked", () => {
    expect(siteTrackerOptions(BACKEND)).toBeUndefined();
    expect(pageTracker(BACKEND)).toBeUndefined();
  });

  it("sends page views to the CMS's ingestion route with the key, after consent and nothing else", () => {
    expect(siteTrackerOptions({ ...BACKEND, trackingKey: KEY })).toEqual({
      ...SITE_TRACKER_OPTIONS,
      endpoint: "https://cms.example.com/cms/api/ingest/events",
      writeKey: KEY,
    });
    expect(SITE_TRACKER_OPTIONS).toEqual({
      consentVersion: 1,
      autoPageViews: true,
      events: {},
      allowedQueryParameters: [],
    });
  });

  it("records nothing and sends nothing until the visitor agrees, and then the page's path alone", async () => {
    const options = siteTrackerOptions({ ...BACKEND, trackingKey: KEY });
    if (options === undefined) throw new Error("no options");
    const collector = createFakeCollector({ endpoint: options.endpoint, writeKey: KEY });
    const localStorage = createMemoryStorage();
    const tracker = createTracker({
      ...options,
      fetch: collector.fetch,
      sendBeacon: null,
      localStorage,
      sessionStorage: createMemoryStorage(),
      crossTab: null,
      page: createFakePage({ href: "https://identgineer.example/account/reset/?code=secret" }),
    });
    tracker.page();
    await tracker.flush();
    expect(collector.requests).toEqual([]);
    expect(tracker.consent.get().state).toBe("unknown");
    // The page view of the page the visitor agreed on, recorded by the tracker itself.
    expect(tracker.consent.grant()).toBe(true);
    await tracker.flush();
    expect(collector.violations).toEqual([]);
    const sent = collector.requests.map((request) => ({
      url: request.url,
      paths: (JSON.parse(request.body) as { events: { path?: string }[] }).events.map(
        (event) => event.path,
      ),
    }));
    expect(sent).toEqual([
      { url: "https://cms.example.com/cms/api/ingest/events", paths: ["/account/reset/"] },
    ]);
    expect(JSON.stringify(collector.requests)).not.toContain("secret");
    tracker.dispose();
  });
});
