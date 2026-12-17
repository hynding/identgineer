import { describe, expect, it } from "vitest";
import {
  RULES,
  gradeFor,
  gradePage,
  structuredFieldToken,
  type PageResponses,
} from "./header-grade";

const URL_GRADED = new URL("https://identgineer.example/docs/");

const SITE_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self' 'sha256-abc='; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "same-origin",
  "strict-transport-security": "max-age=63072000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

const SITE_BODY =
  '<!doctype html><html><head><script src="/assets/bootstrap.js" integrity="sha384-x"></script><script type="module" src="/build/site.esm.js"></script></head><body></body></html>';

function responses(
  headers: Readonly<Record<string, string | readonly string[] | undefined>> = SITE_HEADERS,
  { body = SITE_BODY, redirects = [new URL("http://identgineer.example/docs/"), URL_GRADED] } = {},
): PageResponses {
  const answer = {
    status: 200,
    headers: Object.fromEntries(
      Object.entries(headers).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, typeof value === "string" ? [value] : [...value]]],
      ),
    ),
    body,
  };
  return { url: URL_GRADED, page: answer, cors: answer, redirects };
}

function resultOf(test: string, page: PageResponses): { result: string; modifier: number } {
  const found = gradePage(page).results.find((entry) => entry.test === test);
  if (found === undefined) throw new Error(`no ${test}`);
  return { result: found.result, modifier: found.modifier };
}

describe("the header grade", () => {
  it("names the published rules it scores by", () => {
    expect(RULES).toBe(
      "MDN HTTP Observatory 1.7.2 (npm @mdn/mdn-http-observatory, published 2026-10-26), scoring algorithm 6",
    );
  });

  it("gives a page of the site every test's best result: 145, A+", () => {
    expect(gradePage(responses())).toEqual({
      score: 145,
      grade: "A+",
      results: [
        {
          test: "content-security-policy",
          result: "csp-implemented-with-no-unsafe-default-src-none",
          modifier: 10,
        },
        { test: "cookies", result: "cookies-not-found", modifier: 0 },
        { test: "cross-origin-embedder-policy", result: "coep-not-implemented", modifier: 0 },
        {
          test: "cross-origin-opener-policy",
          result: "coop-implemented-with-same-origin",
          modifier: 10,
        },
        {
          test: "cross-origin-resource-sharing",
          result: "cross-origin-resource-sharing-not-implemented",
          modifier: 0,
        },
        { test: "redirection", result: "redirection-to-https", modifier: 0 },
        { test: "referrer-policy", result: "referrer-policy-private", modifier: 5 },
        {
          test: "strict-transport-security",
          result: "hsts-implemented-max-age-at-least-six-months",
          modifier: 0,
        },
        {
          test: "subresource-integrity",
          result: "sri-implemented-and-all-scripts-loaded-securely",
          modifier: 5,
        },
        { test: "x-content-type-options", result: "x-content-type-options-nosniff", modifier: 0 },
        { test: "x-frame-options", result: "x-frame-options-implemented-via-csp", modifier: 5 },
        {
          test: "cross-origin-resource-policy",
          result: "corp-implemented-with-same-origin",
          modifier: 10,
        },
      ],
    });
  });

  it.each([
    [145, "A+"],
    [100, "A+"],
    [99, "A"],
    [90, "A"],
    [89, "A-"],
    [85, "A-"],
    [84, "B+"],
    [70, "B"],
    [65, "B-"],
    [60, "C+"],
    [50, "C"],
    [45, "C-"],
    [40, "D+"],
    [30, "D"],
    [25, "D-"],
    [24, "F"],
    [0, "F"],
    [-20, "F"],
  ])("grades a score of %i %s", (score, grade) => {
    expect(gradeFor(score)).toBe(grade);
  });

  it("adds no bonus to a page whose penalties take it under 90", () => {
    // Without HSTS (-20), the bonuses (45) are not added: 80, not 125.
    const graded = gradePage(
      responses({ ...SITE_HEADERS, "strict-transport-security": undefined }),
    );
    expect([graded.score, graded.grade]).toEqual([80, "B+"]);
  });

  it("adds the bonuses to a page whose penalties leave it at 90 or more", () => {
    // Without X-Content-Type-Options (-5): 95, then the bonuses.
    const graded = gradePage(responses({ ...SITE_HEADERS, "x-content-type-options": undefined }));
    expect([graded.score, graded.grade]).toEqual([140, "A+"]);
  });

  // Every modifier is a multiple of 5, so 85 is the one score from 85 to 89 a page can have.
  it.each([
    [
      "an HSTS under six months (-10): exactly 90, so the bonuses (45) count",
      { "strict-transport-security": "max-age=60" },
      [135, "A+"],
    ],
    [
      "an embedder policy that is invalid and no X-Content-Type-Options (-5 each): exactly 90",
      { "cross-origin-embedder-policy": "1", "x-content-type-options": undefined },
      [135, "A+"],
    ],
    [
      "an HSTS under six months and no X-Content-Type-Options (-15): 85, so no bonus counts",
      { "strict-transport-security": "max-age=60", "x-content-type-options": undefined },
      [85, "A-"],
    ],
  ])("scores a page with %s", (_, headers, expected) => {
    const graded = gradePage(responses({ ...SITE_HEADERS, ...headers }));
    expect([graded.score, graded.grade]).toEqual(expected);
  });
});

describe("the policy test", () => {
  const csp = (policy: string | undefined, extra: Record<string, string> = {}) =>
    resultOf(
      "content-security-policy",
      responses({ ...SITE_HEADERS, "content-security-policy": policy, ...extra }),
    );

  it.each([
    ["default-src 'self'", "csp-implemented-with-no-unsafe", 5],
    [
      "default-src 'none'; script-src 'self' 'unsafe-inline'",
      "csp-implemented-with-unsafe-inline",
      -20,
    ],
    [
      "default-src 'none'; script-src 'self' 'sha256-a=' 'unsafe-inline'",
      "csp-implemented-with-no-unsafe-default-src-none",
      10,
    ],
    ["default-src 'none'; script-src 'self' data:", "csp-implemented-with-unsafe-inline", -20],
    ["script-src 'self'", "csp-implemented-with-unsafe-inline", -20],
    [
      "default-src 'none'; script-src 'self' 'unsafe-eval'",
      "csp-implemented-with-unsafe-eval",
      -10,
    ],
    [
      "default-src 'none'; style-src 'self' 'unsafe-inline'",
      "csp-implemented-with-unsafe-inline-in-style-src-only",
      0,
    ],
    [
      "default-src 'none'; img-src http://a.example",
      "csp-implemented-with-insecure-scheme-in-passive-content-only",
      -10,
    ],
    [
      "default-src 'none'; connect-src http://a.example",
      "csp-implemented-with-insecure-scheme",
      -20,
    ],
    ["default-src 'none'; script-src 'self'; script-src 'none'", "csp-header-invalid", -25],
    ["x", "csp-header-invalid", -25],
    [undefined, "csp-not-implemented", -25],
  ])("scores %s as %s (%i)", (policy, result, modifier) => {
    expect(csp(policy)).toEqual({ result, modifier });
  });

  it("scores a policy that only reports as one not implemented", () => {
    expect(csp(undefined, { "content-security-policy-report-only": "default-src 'none'" })).toEqual(
      { result: "csp-not-implemented-but-reporting-enabled", modifier: -25 },
    );
  });

  it("refuses to score more than one policy in its headers, which it does not combine", () => {
    expect(() =>
      gradePage(
        responses({
          ...SITE_HEADERS,
          "content-security-policy": ["default-src 'none'", "img-src 'self'"],
        }),
      ),
    ).toThrow("The grade reads one policy, in one header: combining several is not implemented");
  });

  // The Observatory reads a policy in the page with the header's, keeping of each directive the
  // sources both give, and frame-ancestors from the header alone. A page that states its header's
  // policy, but what a meta element may not carry, is therefore scored as its header is.
  it("scores a page that states its header's policy in its markup as it scores the header", () => {
    const stated = (SITE_HEADERS["content-security-policy"] ?? "").replace(
      "; frame-ancestors 'none'",
      "",
    );
    const body = SITE_BODY.replace(
      "<head>",
      `<head><meta http-equiv="Content-Security-Policy" content="${stated}">`,
    );
    expect(gradePage(responses(SITE_HEADERS, { body }))).toEqual(gradePage(responses()));
    const sandboxed = `${stated}; sandbox; report-uri /r`;
    expect(
      gradePage(
        responses(SITE_HEADERS, {
          body: SITE_BODY.replace(
            "<head>",
            `<head><meta http-equiv="content-security-policy" content="${sandboxed}">`,
          ),
        }),
      ),
    ).toEqual(gradePage(responses()));
  });

  it.each([
    [
      "a policy in its markup that its header does not give",
      "default-src 'none'; script-src 'self' 'unsafe-inline'",
    ],
    ["a policy in its markup that leaves out a directive of its header's", "default-src 'none'"],
  ])("refuses to score %s, which it does not combine", (_, stated) => {
    const body = SITE_BODY.replace(
      "<head>",
      `<head><meta http-equiv="Content-Security-Policy" content="${stated}">`,
    );
    expect(() => gradePage(responses(SITE_HEADERS, { body }))).toThrow(
      "The grade reads a policy in the page only where it is the header's, but what a meta element may not carry",
    );
  });

  it("refuses to score a policy in the page without one in its header, or two in the page", () => {
    const meta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'">`;
    expect(() =>
      gradePage(
        responses(
          { ...SITE_HEADERS, "content-security-policy": undefined },
          { body: SITE_BODY.replace("<head>", `<head>${meta}`) },
        ),
      ),
    ).toThrow(
      "The grade reads a policy in the page only where it is the header's, but what a meta element may not carry",
    );
    expect(() =>
      gradePage(
        responses(SITE_HEADERS, { body: SITE_BODY.replace("<head>", `<head>${meta}${meta}`) }),
      ),
    ).toThrow("The grade reads one policy, in one header: combining several is not implemented");
  });
});

describe("the framing test", () => {
  const framing = (headers: Record<string, string | undefined>) =>
    resultOf("x-frame-options", responses({ ...SITE_HEADERS, ...headers }));

  it.each([
    [{}, "x-frame-options-implemented-via-csp", 5],
    [{ "content-security-policy": "default-src 'none'" }, "x-frame-options-sameorigin-or-deny", 5],
    [
      {
        "content-security-policy": "default-src 'none'",
        "x-frame-options": "ALLOW-FROM https://a",
      },
      "x-frame-options-allow-from-origin",
      0,
    ],
    [
      { "content-security-policy": "default-src 'none'", "x-frame-options": undefined },
      "x-frame-options-not-implemented",
      -20,
    ],
    [
      { "content-security-policy": "default-src 'none'", "x-frame-options": "never" },
      "x-frame-options-header-invalid",
      -20,
    ],
  ])("scores %j as %s (%i)", (headers, result, modifier) => {
    expect(framing(headers)).toEqual({ result, modifier });
  });
});

describe("the redirection test", () => {
  const redirection = (redirects: URL[]) =>
    resultOf("redirection", responses(SITE_HEADERS, { redirects }));

  it.each([
    [
      ["http://identgineer.example/docs/", "https://identgineer.example/docs/"],
      "redirection-to-https",
      0,
    ],
    [["http://identgineer.example/docs/"], "redirection-missing", -20],
    [
      ["http://identgineer.example/docs/", "http://www.identgineer.example/docs/"],
      "redirection-not-to-https",
      -20,
    ],
    [
      [
        "http://identgineer.example/docs/",
        "http://www.identgineer.example/",
        "https://identgineer.example/docs/",
      ],
      "redirection-not-to-https-on-initial-redirection",
      -10,
    ],
    [
      ["http://identgineer.example/docs/", "https://www.identgineer.example/docs/"],
      "redirection-off-host-from-http",
      -5,
    ],
  ])("scores the route %j as %s (%i)", (route, result, modifier) => {
    expect(redirection(route.map((address) => new URL(address)))).toEqual({ result, modifier });
  });
});

describe("the transport security test", () => {
  it.each([
    ["max-age=15552000", "hsts-implemented-max-age-at-least-six-months", 0],
    ["max-age=15551999; includeSubDomains", "hsts-implemented-max-age-less-than-six-months", -10],
    ["includeSubDomains", "hsts-header-invalid", -20],
    ["max-age=1, max-age=2", "hsts-header-invalid", -20],
    [undefined, "hsts-not-implemented", -20],
  ])("scores %s as %s (%i)", (value, result, modifier) => {
    expect(
      resultOf(
        "strict-transport-security",
        responses({ ...SITE_HEADERS, "strict-transport-security": value }),
      ),
    ).toEqual({ result, modifier });
  });
});

describe("the other header tests", () => {
  it.each([
    ["referrer-policy", "referrer-policy", "no-referrer", "referrer-policy-private", 5],
    ["referrer-policy", "referrer-policy", "unsafe-url", "referrer-policy-unsafe", -5],
    ["referrer-policy", "referrer-policy", "unsafe-url, same-origin", "referrer-policy-private", 5],
    ["referrer-policy", "referrer-policy", "nonsense", "referrer-policy-header-invalid", -5],
    ["referrer-policy", "referrer-policy", undefined, "referrer-policy-not-implemented", 0],
    [
      "x-content-type-options",
      "x-content-type-options",
      undefined,
      "x-content-type-options-not-implemented",
      -5,
    ],
    [
      "x-content-type-options",
      "x-content-type-options",
      "sniff",
      "x-content-type-options-header-invalid",
      -5,
    ],
    [
      "cross-origin-resource-policy",
      "cross-origin-resource-policy",
      "same-site",
      "corp-implemented-with-same-site",
      10,
    ],
    [
      "cross-origin-resource-policy",
      "cross-origin-resource-policy",
      "cross-origin",
      "corp-implemented-with-cross-origin",
      0,
    ],
    [
      "cross-origin-resource-policy",
      "cross-origin-resource-policy",
      "everyone",
      "corp-header-invalid",
      -5,
    ],
    [
      "cross-origin-resource-policy",
      "cross-origin-resource-policy",
      undefined,
      "corp-not-implemented",
      0,
    ],
    [
      "cross-origin-opener-policy",
      "cross-origin-opener-policy",
      "unsafe-none",
      "coop-implemented-with-unsafe-none",
      0,
    ],
    [
      "cross-origin-opener-policy",
      "cross-origin-opener-policy",
      'same-origin; report-to="a"',
      "coop-implemented-with-same-origin",
      10,
    ],
    [
      "cross-origin-opener-policy",
      "cross-origin-opener-policy",
      "same origin",
      "coop-header-invalid",
      -5,
    ],
    [
      "cross-origin-opener-policy",
      "cross-origin-opener-policy",
      undefined,
      "coop-not-implemented",
      0,
    ],
    [
      "cross-origin-embedder-policy",
      "cross-origin-embedder-policy",
      "require-corp",
      "coep-implemented-with-require-corp",
      10,
    ],
    [
      "cross-origin-embedder-policy",
      "cross-origin-embedder-policy",
      "credentialless",
      "coep-implemented-with-credentialless",
      10,
    ],
    [
      "cross-origin-embedder-policy",
      "cross-origin-embedder-policy",
      "unsafe-none",
      "coep-implemented-with-unsafe-none",
      0,
    ],
    [
      "cross-origin-embedder-policy",
      "cross-origin-embedder-policy",
      "1",
      "coep-header-invalid",
      -5,
    ],
  ])("%s: scores %s: %s as %s (%i)", (test, header, value, result, modifier) => {
    expect(resultOf(test, responses({ ...SITE_HEADERS, [header]: value }))).toEqual({
      result,
      modifier,
    });
  });

  it("scores an opener policy sent twice as invalid", () => {
    expect(
      resultOf(
        "cross-origin-opener-policy",
        responses({
          ...SITE_HEADERS,
          "cross-origin-opener-policy": ["same-origin", "same-origin"],
        }),
      ),
    ).toEqual({ result: "coop-header-invalid", modifier: -5 });
  });
});

describe("the cross-origin sharing test", () => {
  it.each([
    [
      { "access-control-allow-origin": "*" },
      "cross-origin-resource-sharing-implemented-with-public-access",
      0,
    ],
    [
      { "access-control-allow-origin": "https://a.example" },
      "cross-origin-resource-sharing-implemented-with-restricted-access",
      0,
    ],
    [
      {
        "access-control-allow-origin": "https://http-observatory.security.mozilla.org",
        "access-control-allow-credentials": "true",
      },
      "cross-origin-resource-sharing-implemented-with-universal-access",
      -50,
    ],
  ])("scores %j as %s (%i)", (headers, result, modifier) => {
    const page = responses();
    const cors = {
      ...page.cors,
      headers: {
        ...page.cors.headers,
        ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value]])),
      },
    };
    expect(resultOf("cross-origin-resource-sharing", { ...page, cors })).toEqual({
      result,
      modifier,
    });
  });
});

describe("the integrity test", () => {
  const integrity = (body: string, type = "text/html; charset=utf-8") =>
    resultOf(
      "subresource-integrity",
      responses({ ...SITE_HEADERS, "content-type": type }, { body }),
    );

  it.each([
    [
      '<script src="/a.js"></script>',
      "sri-not-implemented-but-all-scripts-loaded-from-secure-origin",
      0,
    ],
    ["<script>1</script>", "sri-not-implemented-but-all-scripts-loaded-from-secure-origin", 0],
    ["<p>no script</p>", "sri-not-implemented-but-no-scripts-loaded", 0],
  ])("scores %s as %s (%i)", (body, result, modifier) => {
    expect(integrity(body)).toEqual({ result, modifier });
  });

  it("needs no integrity of a response that is not a page", () => {
    expect(integrity("{}", "application/json")).toEqual({
      result: "sri-not-implemented-response-not-html",
      modifier: 0,
    });
  });

  it("refuses to score a script of another origin, which the site never loads", () => {
    expect(() => integrity('<script src="https://cdn.example/a.js"></script>')).toThrow(
      "https://cdn.example/a.js is not an address on the site: the grade judges no other origin",
    );
    expect(() => integrity('<script src="//cdn.example/a.js"></script>')).toThrow(
      "//cdn.example/a.js is not an address on the site: the grade judges no other origin",
    );
  });
});

describe("the cookie test", () => {
  it("refuses to score a cookie, which the site never sets", () => {
    expect(() => gradePage(responses({ ...SITE_HEADERS, "set-cookie": "a=b" }))).toThrow(
      "The page sets a cookie: the grade does not judge cookies, which the site never sets",
    );
  });
});

describe("the token of a structured field", () => {
  it.each([
    ["same-origin", "same-origin"],
    ["  same-origin  ", "same-origin"],
    ['same-origin; report-to="a"', "same-origin"],
    ['same-origin;report-to="a;b"', "same-origin"],
    ["require-corp; a; b=1; c=?0", "require-corp"],
    ["*", "*"],
    ["same origin", null],
    ["", null],
    ["1", null],
    ['same-origin; a="x', null],
    ['same-origin; a=x"y', null],
    ["same-origin; A=1", null],
    ["same-origin;", null],
    // As the Observatory's strict RFC 8941 parser reads a parameter: no space before its `;`,
    // only spaces after it, and a value that is a bare item.
    ['same-origin; a="x \\" y"', "same-origin"],
    ["same-origin; a=-12; b=3.25; c=:aGk=:; d=x/y", "same-origin"],
    ["same-origin ; a=1", null],
    ["same-origin;\ta=1", null],
    ["same-origin; a=1.2.3", null],
    ["same-origin; a=1.2345", null],
    ["same-origin; a=1234567890123.5", null],
    ["same-origin; a=1234567890123456", null],
    ["same-origin; a=?2", null],
    ["same-origin; a=-", null],
    ["same-origin; a=:a!:", null],
    ['same-origin; a="x\\y"', null],
  ])("reads %j as %j", (value, token) => {
    expect(structuredFieldToken(value)).toBe(token);
  });

  // An input that a pattern with a parameter value read two ways would take exponential time over.
  const adversarial = (length: number): string =>
    `*;*=${'"";*='.repeat(Math.ceil(length / 5))}`.slice(0, length) + " x";

  it.each([1024, 100_000])(
    "answers within a time bound for %i characters built to backtrack",
    (length) => {
      const started = performance.now();
      expect(structuredFieldToken(adversarial(length))).toBeNull();
      expect(performance.now() - started).toBeLessThan(100);
    },
    5_000,
  );

  it("grades a page whose opener policy is built to backtrack within a time bound", () => {
    const started = performance.now();
    expect(
      resultOf(
        "cross-origin-opener-policy",
        responses({ ...SITE_HEADERS, "cross-origin-opener-policy": adversarial(100_000) }),
      ),
    ).toEqual({ result: "coop-header-invalid", modifier: -5 });
    expect(performance.now() - started).toBeLessThan(500);
  }, 5_000);
});

// The Observatory reads headers as Node does (axios): a header sent twice is one value, joined with
// ", ", but for those Node keeps the first of (content-type among them).
describe("a header sent twice", () => {
  it.each([
    [
      "strict-transport-security",
      "max-age=63072000",
      "strict-transport-security",
      "hsts-header-invalid",
      -20,
    ],
    [
      "x-content-type-options",
      "nosniff",
      "x-content-type-options",
      "x-content-type-options-header-invalid",
      -5,
    ],
    [
      "access-control-allow-origin",
      "*",
      "cross-origin-resource-sharing",
      "cross-origin-resource-sharing-implemented-with-restricted-access",
      0,
    ],
  ])(
    "reads %s: %s twice as one value joined with a comma",
    (header, value, test, result, modifier) => {
      expect(resultOf(test, responses({ ...SITE_HEADERS, [header]: [value, value] }))).toEqual({
        result,
        modifier,
      });
    },
  );

  it("reads X-Frame-Options sent twice as one value joined with a comma", () => {
    const policy = SITE_HEADERS["content-security-policy"]?.replace("; frame-ancestors 'none'", "");
    expect(
      resultOf(
        "x-frame-options",
        responses({
          ...SITE_HEADERS,
          "content-security-policy": policy,
          "x-frame-options": ["DENY", "DENY"],
        }),
      ),
    ).toEqual({ result: "x-frame-options-header-invalid", modifier: -20 });
  });

  it("reads the first of two content types, as Node keeps it", () => {
    expect(
      resultOf(
        "subresource-integrity",
        responses({ ...SITE_HEADERS, "content-type": ["text/html", "text/plain"] }),
      ),
    ).toEqual({ result: "sri-implemented-and-all-scripts-loaded-securely", modifier: 5 });
  });
});
