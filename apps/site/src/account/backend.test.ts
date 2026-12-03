import { describe, expect, it } from "vitest";
import {
  BACKEND_META,
  TRACKING_KEY_META,
  backendMetaTags,
  cmsBaseUrl,
  ingestEndpoint,
  readSiteBackend,
  siteBackendFrom,
} from "./backend";

describe("the CMS address", () => {
  it.each([
    ["https://cms.example.com", "https://cms.example.com/"],
    ["https://example.com/cms/", "https://example.com/cms/"],
    ["https://example.com/cms", "https://example.com/cms/"],
    ["http://localhost:1337", "http://localhost:1337/"],
    ["http://127.0.0.1:8000/", "http://127.0.0.1:8000/"],
    ["http://[::1]:8000", "http://[::1]:8000/"],
    ["HTTPS://CMS.Example.COM/Api", "https://cms.example.com/Api/"],
    ["https://bücher.example/", "https://xn--bcher-kva.example/"],
    ["https://xn--bcher-kva.example:8443/", "https://xn--bcher-kva.example:8443/"],
    ["https://10.0.0.5/", "https://10.0.0.5/"],
    ["https://[2001:db8::1]:8443/", "https://[2001:db8::1]:8443/"],
    ["https://cms/", "https://cms/"],
  ])("%s is read as %s", (given, base) => {
    expect(cmsBaseUrl(given)).toEqual({ ok: true, url: new URL(base) });
  });

  it.each([
    ["http://cms.example.com", /https: is required/],
    ["ftp://cms.example.com", /https: is required/],
    ["javascript:alert(1)", /https: is required/],
    ["https://user:secret@cms.example.com", /credentials/],
    ["https://cms.example.com/?draft=1", /query or a fragment/],
    ["https://cms.example.com/#x", /query or a fragment/],
    ["https://cms.example.com/?", /query or a fragment/],
    ["not a url", /is not an address/],
    ["https://cms example.com/", /is not an address/],
  ])("%s is refused", (given, reason) => {
    const result = cmsBaseUrl(given);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toMatch(reason);
  });
});

const KEY = "pk_0123456789abcdefghijklmnopqrstuvwxyzABCD";

describe("the CMS address's host", () => {
  // Its origin is a source of the page's policy, which takes a host with a wildcard, a quote, a
  // semicolon or a comma for something else: only a name of letters, digits and hyphens, an IPv4
  // address or a bracketed IPv6 address is a host a policy names as it is.
  it.each([
    "https://*.example.com/",
    "https://*/",
    "https://a;sandbox/",
    "https://cms.example.com;report-uri/",
    "https://a%2a.com/",
    "https://a%3bb.com/",
    "https://a,b.example.com/",
    "https://'self'/",
    'https://"cms".example.com/',
    "https://cms.example.com./",
    "https://localhost./",
    "https://cms..example.com/",
    "https://-cms.example.com/",
    "https://cms-.example.com/",
    "https://cms_api.example.com/",
    "https://cms!.example.com/",
    "https://cms$.example.com/",
    "https://cms&.example.com/",
    "https://cms(1).example.com/",
    "https://cms+1.example.com/",
    "https://cms=1.example.com/",
    "https://cms~1.example.com/",
    `https://${"a".repeat(64)}.example.com/`,
    `https://${Array.from({ length: 64 }, () => "abc").join(".")}/`,
  ])("%s is refused", (given) => {
    const result = cmsBaseUrl(given);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toMatch(
      /^the host is not a name of letters, digits and hyphens, an IPv4 address or a bracketed IPv6 address$/,
    );
  });

  it.each(["https://cms.example.com:0/", "http://localhost:0/", "https://cms.example.com:00/"])(
    "%s, on port 0, which nothing listens on, is refused",
    (given) => {
      const result = cmsBaseUrl(given);
      expect(result.ok).toBe(false);
      expect(result.ok ? "" : result.reason).toBe("port 0 is refused");
    },
  );

  it("keeps a port other than 0", () => {
    const result = cmsBaseUrl("http://localhost:1337/");
    expect(result.ok ? result.url.href : result.reason).toBe("http://localhost:1337/");
  });

  it("is refused in a page's head as at build time", () => {
    for (const address of ["https://*.example.com/", "https://a;sandbox/", "https://a%2a.com/"]) {
      expect(readSiteBackend(headWith({ [BACKEND_META]: address }))).toBeUndefined();
    }
  });
});

describe("the backend a build is given", () => {
  it("is none, with nothing to say, when IDG_CMS_URL is unset or empty", () => {
    expect(siteBackendFrom({})).toEqual({ backend: undefined, warnings: [] });
    expect(siteBackendFrom({ IDG_CMS_URL: "  " })).toEqual({ backend: undefined, warnings: [] });
  });

  it("is the CMS's address, its origin, and no tracker without a key", () => {
    expect(siteBackendFrom({ IDG_CMS_URL: " https://example.com/cms " })).toEqual({
      backend: { baseUrl: "https://example.com/cms/", origin: "https://example.com" },
      warnings: [],
    });
  });

  it("carries the site's own tracking key when one is given", () => {
    expect(
      siteBackendFrom({ IDG_CMS_URL: "http://localhost:1337", IDG_TRACKING_KEY: ` ${KEY} ` }),
    ).toEqual({
      backend: {
        baseUrl: "http://localhost:1337/",
        origin: "http://localhost:1337",
        trackingKey: KEY,
      },
      warnings: [],
    });
  });

  it("is none when the address is refused, and says why without printing it", () => {
    const secret = "http://token-in-here@cms.example.com";
    const { backend, warnings } = siteBackendFrom({ IDG_CMS_URL: secret, IDG_TRACKING_KEY: KEY });
    expect(backend).toBeUndefined();
    expect(warnings).toEqual([
      "Accounts: IDG_CMS_URL is refused (https: is required, or http: on localhost); the account pages say this build has no backend",
      "Tracking: IDG_TRACKING_KEY is set but there is no backend; the site does not track itself",
    ]);
    expect(warnings.join("\n")).not.toContain("token-in-here");
  });

  it.each([
    ["too short", "pk_short"],
    ["markup", `${KEY}<script>`],
    ["a space inside", "pk_0123456789 abcdefghij"],
    ["too long", "k".repeat(129)],
  ])("drops a tracking key that is %s, keeping the backend", (_, key) => {
    const { backend, warnings } = siteBackendFrom({
      IDG_CMS_URL: "https://cms.example.com",
      IDG_TRACKING_KEY: key,
    });
    expect(backend).toEqual({
      baseUrl: "https://cms.example.com/",
      origin: "https://cms.example.com",
    });
    expect(warnings).toEqual([
      "Tracking: IDG_TRACKING_KEY is not a property's ingest key (16 to 128 letters, digits, - or _); the site does not track itself",
    ]);
  });

  it("names the endpoint the tracker sends to, under the CMS's path", () => {
    expect(
      ingestEndpoint({ baseUrl: "https://example.com/cms/", origin: "https://example.com" }),
    ).toBe("https://example.com/cms/api/ingest/events");
  });
});

/** A document's head holding these meta tags, as `querySelector` finds them. */
function headWith(tags: Readonly<Record<string, string>>) {
  return {
    querySelector: (selector: string) => {
      const name = /^meta\[name="([a-z-]+)"\]$/.exec(selector)?.[1];
      const content = name === undefined ? undefined : tags[name];
      return content === undefined ? null : { getAttribute: () => content };
    },
  };
}

describe("the backend a page reads from its head", () => {
  it("is what the build wrote, through the same checks", () => {
    const backend = {
      baseUrl: "https://cms.example.com/",
      origin: "https://cms.example.com",
      trackingKey: KEY,
    };
    const tags = Object.fromEntries(
      backendMetaTags(backend).map(({ name, content }) => [name, content]),
    );
    expect(tags).toEqual({ [BACKEND_META]: "https://cms.example.com/", [TRACKING_KEY_META]: KEY });
    expect(readSiteBackend(headWith(tags))).toEqual(backend);
  });

  it("is none without the tag, and none for an address the checks refuse", () => {
    expect(readSiteBackend(headWith({}))).toBeUndefined();
    expect(readSiteBackend(headWith({ [BACKEND_META]: "javascript:alert(1)" }))).toBeUndefined();
    expect(readSiteBackend(headWith({ [BACKEND_META]: "http://evil.example/" }))).toBeUndefined();
  });

  it("writes no tag for a build without a backend, and no key tag without a key", () => {
    expect(backendMetaTags(undefined)).toEqual([]);
    expect(
      backendMetaTags({ baseUrl: "https://cms.example.com/", origin: "https://cms.example.com" }),
    ).toEqual([{ name: BACKEND_META, content: "https://cms.example.com/" }]);
  });

  it("drops a key the checks refuse", () => {
    expect(
      readSiteBackend(
        headWith({ [BACKEND_META]: "https://cms.example.com/", [TRACKING_KEY_META]: "x" }),
      ),
    ).toEqual({ baseUrl: "https://cms.example.com/", origin: "https://cms.example.com" });
  });
});
