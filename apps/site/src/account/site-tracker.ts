import { createTracker, type Tracker, type TrackerOptions } from "@identgineer/tracking";
import { ingestEndpoint, type SiteBackend } from "./backend.ts";

/**
 * What the site tracks of itself: page views and nothing else, each with its path and no query
 * (a reset link's code included), and only once the visitor has agreed.
 */
export const SITE_TRACKER_OPTIONS = {
  consentVersion: 1,
  autoPageViews: true,
  events: {},
  allowedQueryParameters: [],
} as const satisfies Partial<TrackerOptions>;

/** The tracker's options for a build with the key of the property it tracks itself under. */
export function siteTrackerOptions(backend: SiteBackend): TrackerOptions | undefined {
  if (backend.trackingKey === undefined) return undefined;
  return {
    ...SITE_TRACKER_OPTIONS,
    endpoint: ingestEndpoint(backend),
    writeKey: backend.trackingKey,
  };
}

/**
 * The page's tracker, or none when the build names no property: the consent banner then has
 * nothing to ask about, and draws nothing. The tracker sends nothing until consent is granted.
 */
export function pageTracker(backend: SiteBackend): Tracker | undefined {
  const options = siteTrackerOptions(backend);
  return options === undefined ? undefined : createTracker(options);
}
