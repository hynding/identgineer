import { ingestEndpoint, type SiteBackend } from "./backend.ts";

/** What stands for the key: the site is never told a property's ingest key, which the CMS shows. */
export const KEY_PLACEHOLDER = "YOUR_PROPERTY_INGEST_KEY";

/**
 * The code that adds the tracker to a property's pages, sending to the build's backend. It is the
 * same for every property but for the key, which the site cannot read, so it is shown once.
 */
export function trackerSnippet(backend: SiteBackend): string {
  return [
    'import { createTracker } from "@identgineer/tracking";',
    "",
    "const tracker = createTracker({",
    `  endpoint: ${JSON.stringify(ingestEndpoint(backend))},`,
    `  writeKey: "${KEY_PLACEHOLDER}", // the property's ingest key, from the CMS`,
    "  consentVersion: 1,",
    "  autoPageViews: true,",
    "  events: {},",
    "});",
    "",
    "// Nothing is sent until the visitor agrees: give the banner the tracker's consent.",
    'document.querySelector("idg-consent-banner").consent = tracker.consent;',
    "",
  ].join("\n");
}
