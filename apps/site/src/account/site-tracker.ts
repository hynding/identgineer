import {
  createTracker,
  followConsentAsking,
  type Tracker,
  type TrackerOptions,
} from "@identgineer/tracking";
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

/**
 * The attribute the head script sets on the root element, before the first paint, when the tracker
 * will ask the visitor for consent: the site's stylesheet shows the consent banner drawn into the
 * page only under it.
 */
export const CONSENT_ASKING_ATTRIBUTE = "data-idg-consent-asking";

/** The tracker's options for a build with the key of the property it tracks itself under. */
export function siteTrackerOptions(backend: SiteBackend): TrackerOptions | undefined {
  if (backend.trackingKey === undefined) return undefined;
  return {
    ...SITE_TRACKER_OPTIONS,
    endpoint: ingestEndpoint(backend),
    writeKey: backend.trackingKey,
  };
}

/** The trackers made so far in this page, by the property and the ingest route they send to. */
const made = new Map<string, Tracker>();

/**
 * The page's tracker, or none when the build names no property: the consent banner then has
 * nothing to ask about, and draws nothing. The tracker sends nothing until consent is granted.
 * The shell asks for it on every render of a page, so it is made once and kept: making it again,
 * even to be handed the same one, would build its options and reach for the page's storages each
 * time.
 */
export function pageTracker(backend: SiteBackend): Tracker | undefined {
  if (backend.trackingKey === undefined) return undefined;
  const key = `${backend.baseUrl}\n${backend.trackingKey}`;
  const kept = made.get(key);
  if (kept !== undefined) return kept;
  const options = siteTrackerOptions(backend);
  if (options === undefined) return undefined;
  const tracker = createTracker(options);
  made.set(key, tracker);
  followOnce(tracker);
  return tracker;
}

const followed = new WeakSet<Tracker>();

/**
 * From the moment the page has its tracker, the root's mark follows whether it asks, so the banner
 * comes back after a withdrawal or a choice cleared in another tab, and goes once one is made; the
 * head script marked it until then. The tracker is shared by every caller, so it is followed once.
 */
function followOnce(tracker: Tracker): void {
  if (followed.has(tracker)) return;
  followed.add(tracker);
  followConsentAsking(tracker.consent, { attribute: CONSENT_ASKING_ATTRIBUTE });
}
