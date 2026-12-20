import { ingestEndpoint, type SiteBackend } from "./backend.ts";

/** What stands for the key where no property's key is shown. */
export const KEY_PLACEHOLDER = "YOUR_PROPERTY_INGEST_KEY";

/**
 * The code that adds the tracker to a property's pages, sending to the build's backend. It is the
 * same for every property but for the key: the placeholder unless a property's key is given, which
 * the page has only when the property was just created or its owner asked to see it.
 */
export function trackerSnippet(backend: SiteBackend, ingestKey: string = KEY_PLACEHOLDER): string {
  return [
    'import { createTracker } from "@identgineer/tracking";',
    "",
    "const tracker = createTracker({",
    `  endpoint: ${JSON.stringify(ingestEndpoint(backend))},`,
    `  writeKey: ${JSON.stringify(ingestKey)}, // the property's ingest key`,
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
