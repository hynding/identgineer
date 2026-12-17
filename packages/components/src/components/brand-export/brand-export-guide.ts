import type * as GuideWriter from "@identgineer/brand/guide";

/**
 * The brand package's guide writer, fetched when a visitor asks for the guide and not with the
 * element: a page that shows the export loads none of it until then. A browser keeps a module whose
 * fetch failed, so a second call after a failure fails again without fetching; only a reload tries
 * again, which is what the element then says.
 */
export function loadGuideWriter(): Promise<typeof GuideWriter> {
  return import("@identgineer/brand/guide");
}
