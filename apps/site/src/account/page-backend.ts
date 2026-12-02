import { readSiteBackend, type SiteBackend } from "./backend.ts";

/**
 * The backend the build wrote into this page's head, read where the page is drawn: by the
 * prerenderer, whose document has the same head, and in the browser.
 */
export function pageBackend(): SiteBackend | undefined {
  return readSiteBackend(document.head);
}
