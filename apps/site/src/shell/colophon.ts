import type { SiteBackend } from "../account/backend";

/**
 * The footer's last line. A build without a backend sends no request to any other site; a build
 * with one sends the account's requests to its CMS from every page (the account's link asks who is
 * signed in), and, where it tracks itself, the page views a visitor agreed to.
 */
export function colophonText(backend: SiteBackend | undefined): string {
  if (backend === undefined) {
    return "Built from its own components and tokens, with no request to any other site. MIT licence.";
  }
  const purpose =
    backend.trackingKey === undefined
      ? "for your account"
      : "for your account and, once you agree, to count page views";
  return `Built from its own components and tokens. The only other site it sends requests to is its CMS, ${purpose}. MIT licence.`;
}
