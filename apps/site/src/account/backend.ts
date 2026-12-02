/**
 * The backend a build is given: the CMS that serves the reading pages' content at build time, and
 * the identity, dashboard and ingestion APIs the account pages, the dashboard and the site's own
 * tracker call in the browser. One setting names it, `IDG_CMS_URL`; the site's own tracker also
 * needs the ingest key of the property it tracks itself under, `IDG_TRACKING_KEY`.
 */
export interface SiteBackend {
  /** The CMS's address with a slash at the end, the base of its API's paths. */
  readonly baseUrl: string;
  /** Its origin: what the policy lets the page connect to, and nothing wider. */
  readonly origin: string;
  /** The public ingest key of the property the site tracks itself under, when one is set. */
  readonly trackingKey?: string;
}

/** The meta tags a page carries its backend in, written by the prerenderer, read by the page. */
export const BACKEND_META = "idg-backend";
export const TRACKING_KEY_META = "idg-tracking-key";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The tracker's write key, as `@identgineer/tracking` takes it (the CMS issues `pk_` and 40). */
const TRACKING_KEY = /^[A-Za-z0-9_-]{16,128}$/;

/** A label of a host name: letters, digits and hyphens, not at either end, at most 63. */
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6 = /^\[[0-9a-f:.]+\]$/;

/**
 * Whether a parsed host is one a policy can name as it is: a name of letters, digits and hyphens
 * (an international name is in its punycode form once parsed), an IPv4 address or a bracketed IPv6
 * address. The parser takes much else, a `*`, a `;`, a `,` or a quote among it, any of which would
 * turn the policy's source for the backend into a wildcard, another directive or another source.
 */
function plainHost(hostname: string): boolean {
  if (IPV4.test(hostname) || IPV6.test(hostname)) return true;
  return hostname.length <= 253 && hostname.split(".").every((label) => LABEL.test(label));
}

/**
 * The CMS's address as a base for its API's paths, or why it is not used. The build's settings,
 * the CMS's content, the policy and the page's own reading of its head all check it here.
 */
export function cmsBaseUrl(
  value: string,
): { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: string } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // The value is never printed: an address the parser refuses may still hold a token.
    return { ok: false, reason: "it is not an address" };
  }
  const local = url.protocol === "http:" && LOOPBACK.has(url.hostname);
  if (url.protocol !== "https:" && !local) {
    return { ok: false, reason: "https: is required, or http: on localhost" };
  }
  if (!plainHost(url.hostname)) {
    return {
      ok: false,
      reason:
        "the host is not a name of letters, digits and hyphens, an IPv4 address or a bracketed IPv6 address",
    };
  }
  if (url.port === "0") return { ok: false, reason: "port 0 is refused" };
  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "an address with credentials is refused" };
  }
  if (url.search !== "" || url.hash !== "" || value.includes("?") || value.includes("#")) {
    return { ok: false, reason: "an address with a query or a fragment is refused" };
  }
  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
  return { ok: true, url };
}

function backendOf(address: string, key: string | undefined): SiteBackend | undefined {
  const base = cmsBaseUrl(address);
  if (!base.ok) return undefined;
  const backend = { baseUrl: base.url.href, origin: base.url.origin };
  return key !== undefined && TRACKING_KEY.test(key) ? { ...backend, trackingKey: key } : backend;
}

/**
 * The backend of a build, from its settings. A refused setting never fails the build, as a CMS that
 * cannot be read never does: the build has no backend, or no tracker, and says why. The address is
 * never printed, since it may hold a token.
 */
export function siteBackendFrom(environment: Readonly<Record<string, string | undefined>>): {
  readonly backend: SiteBackend | undefined;
  readonly warnings: readonly string[];
} {
  const address = environment.IDG_CMS_URL?.trim() ?? "";
  const key = environment.IDG_TRACKING_KEY?.trim() ?? "";
  const warnings: string[] = [];
  const base = address === "" ? undefined : cmsBaseUrl(address);
  if (base?.ok === false) {
    warnings.push(
      `Accounts: IDG_CMS_URL is refused (${base.reason}); the account pages say this build has no backend`,
    );
  }
  const backend = base?.ok === true ? backendOf(address, key === "" ? undefined : key) : undefined;
  if (key !== "" && backend === undefined) {
    warnings.push(
      "Tracking: IDG_TRACKING_KEY is set but there is no backend; the site does not track itself",
    );
  } else if (key !== "" && backend?.trackingKey === undefined) {
    warnings.push(
      "Tracking: IDG_TRACKING_KEY is not a property's ingest key (16 to 128 letters, digits, - or _); the site does not track itself",
    );
  }
  return { backend, warnings };
}

/** Where the site's own tracker sends its events: the CMS's ingestion route. */
export function ingestEndpoint(backend: SiteBackend): string {
  return new URL("api/ingest/events", backend.baseUrl).href;
}

/** The head's meta tags that carry the backend to the page: none for a build without one. */
export function backendMetaTags(
  backend: SiteBackend | undefined,
): readonly { readonly name: string; readonly content: string }[] {
  if (backend === undefined) return [];
  const tags = [{ name: BACKEND_META, content: backend.baseUrl }];
  return backend.trackingKey === undefined
    ? tags
    : [...tags, { name: TRACKING_KEY_META, content: backend.trackingKey }];
}

interface MetaLookup {
  querySelector(selector: string): { getAttribute(name: string): string | null } | null;
}

/**
 * The backend the build wrote into the page's head, checked again as the build checked it, or
 * none: a page of a build without a backend has no tag.
 */
export function readSiteBackend(head: MetaLookup): SiteBackend | undefined {
  const read = (name: string) =>
    head.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? undefined;
  const address = read(BACKEND_META);
  return address === undefined ? undefined : backendOf(address, read(TRACKING_KEY_META));
}
