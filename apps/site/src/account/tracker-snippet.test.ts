import { describe, expect, it } from "vitest";
import { KEY_PLACEHOLDER, trackerSnippet } from "./tracker-snippet";

describe("the snippet that adds the tracker to a property's pages", () => {
  it("sends to the build's backend and leaves the property's key to be filled in", () => {
    expect(
      trackerSnippet({
        baseUrl: "https://cms.example.com/cms/",
        origin: "https://cms.example.com",
      }),
    ).toBe(
      [
        'import { createTracker } from "@identgineer/tracking";',
        "",
        "const tracker = createTracker({",
        '  endpoint: "https://cms.example.com/cms/api/ingest/events",',
        `  writeKey: "${KEY_PLACEHOLDER}", // the property's ingest key`,
        "  consentVersion: 1,",
        "  autoPageViews: true,",
        "  events: {},",
        "});",
        "",
        "// Nothing is sent until the visitor agrees: give the banner the tracker's consent.",
        'document.querySelector("idg-consent-banner").consent = tracker.consent;',
        "",
      ].join("\n"),
    );
  });

  it("holds the endpoint as a JSON string, so no address can end the line it is on", () => {
    const snippet = trackerSnippet({
      baseUrl: 'https://cms.example.com/a"b/',
      origin: "https://cms.example.com",
    });
    expect(snippet).toContain('endpoint: "https://cms.example.com/a%22b/api/ingest/events",');
  });

  it("holds a property's key when given one, as a JSON string", () => {
    const backend = { baseUrl: "https://cms.example.com/", origin: "https://cms.example.com" };
    const key = `pk_${"a1".repeat(20)}`;
    expect(trackerSnippet(backend, key)).toContain(
      `  writeKey: "${key}", // the property's ingest key`,
    );
    expect(trackerSnippet(backend, 'pk_"x')).toContain('writeKey: "pk_\\"x",');
  });
});
