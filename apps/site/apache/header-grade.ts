import { Window } from "happy-dom";

/**
 * The rules the grade scores by, as published: MDN's HTTP Observatory, whose tests and score table
 * (`src/analyzer/tests/*.js`, `src/grader/charts.js`) this module follows test by test, for what a
 * static site served by Apache can send. What it does not combine (several policies, a policy in a
 * `<meta>` other than its header's), and what the site never does (a cookie, a script of another origin), it refuses to
 * score rather than score wrongly. The HSTS preload list is not consulted: a preloaded host would
 * score 5 more, never less.
 */
export const RULES =
  "MDN HTTP Observatory 1.7.2 (npm @mdn/mdn-http-observatory, published 2026-10-26), scoring algorithm 6";

/** The origin the Observatory asks with, to see whether a page is shared across origins. */
export const CORS_ORIGIN = "https://http-observatory.security.mozilla.org";

export interface GradedAnswer {
  readonly status: number;
  /** Each header's name in lower case, with every value it was sent with. */
  readonly headers: Readonly<Record<string, readonly string[]>>;
  readonly body: string;
}

export interface PageResponses {
  /** The page's address over HTTPS. */
  readonly url: URL;
  /** The page as it is served over HTTPS. */
  readonly page: GradedAnswer;
  /** The page asked for with `Origin: CORS_ORIGIN`. */
  readonly cors: GradedAnswer;
  /** The route from the page's address over plain HTTP: that address, then each one redirected to. */
  readonly redirects: readonly URL[];
}

export interface TestResult {
  readonly test: string;
  readonly result: string;
  readonly modifier: number;
}

export interface Grade {
  readonly score: number;
  readonly grade: string;
  readonly results: readonly TestResult[];
}

/** The score table's modifier of each result (`SCORE_TABLE`). */
const MODIFIERS: Readonly<Record<string, number>> = {
  "csp-implemented-with-no-unsafe-default-src-none": 10,
  "csp-implemented-with-no-unsafe": 5,
  "csp-implemented-with-unsafe-inline-in-style-src-only": 0,
  "csp-implemented-with-insecure-scheme-in-passive-content-only": -10,
  "csp-implemented-with-unsafe-eval": -10,
  "csp-implemented-with-unsafe-inline": -20,
  "csp-implemented-with-insecure-scheme": -20,
  "csp-header-invalid": -25,
  "csp-not-implemented": -25,
  "csp-not-implemented-but-reporting-enabled": -25,
  "cookies-not-found": 0,
  "cross-origin-resource-sharing-not-implemented": 0,
  "cross-origin-resource-sharing-implemented-with-public-access": 0,
  "cross-origin-resource-sharing-implemented-with-restricted-access": 0,
  "cross-origin-resource-sharing-implemented-with-universal-access": -50,
  "redirection-to-https": 0,
  "redirection-off-host-from-http": -5,
  "redirection-not-to-https-on-initial-redirection": -10,
  "redirection-not-to-https": -20,
  "redirection-missing": -20,
  "referrer-policy-private": 5,
  "referrer-policy-not-implemented": 0,
  "referrer-policy-unsafe": -5,
  "referrer-policy-header-invalid": -5,
  "hsts-implemented-max-age-at-least-six-months": 0,
  "hsts-implemented-max-age-less-than-six-months": -10,
  "hsts-not-implemented": -20,
  "hsts-header-invalid": -20,
  "sri-implemented-and-all-scripts-loaded-securely": 5,
  "sri-not-implemented-response-not-html": 0,
  "sri-not-implemented-but-no-scripts-loaded": 0,
  "sri-not-implemented-but-all-scripts-loaded-from-secure-origin": 0,
  "x-content-type-options-nosniff": 0,
  "x-content-type-options-not-implemented": -5,
  "x-content-type-options-header-invalid": -5,
  "x-frame-options-implemented-via-csp": 5,
  "x-frame-options-sameorigin-or-deny": 5,
  "x-frame-options-allow-from-origin": 0,
  "x-frame-options-not-implemented": -20,
  "x-frame-options-header-invalid": -20,
  "corp-header-invalid": -5,
  "corp-implemented-with-cross-origin": 0,
  "corp-implemented-with-same-origin": 10,
  "corp-implemented-with-same-site": 10,
  "corp-not-implemented": 0,
  "coep-implemented-with-require-corp": 10,
  "coep-implemented-with-credentialless": 10,
  "coep-implemented-with-unsafe-none": 0,
  "coep-not-implemented": 0,
  "coep-header-invalid": -5,
  "coop-implemented-with-same-origin": 10,
  "coop-implemented-with-same-origin-allow-popups": 10,
  "coop-implemented-with-noopener-allow-popups": 10,
  "coop-implemented-with-unsafe-none": 0,
  "coop-not-implemented": 0,
  "coop-header-invalid": -5,
};

/** The least score of each grade (`GRADE_CHART`), from the best. */
const GRADES: readonly (readonly [number, string])[] = [
  [100, "A+"],
  [90, "A"],
  [85, "A-"],
  [80, "B+"],
  [70, "B"],
  [65, "B-"],
  [60, "C+"],
  [50, "C"],
  [45, "C-"],
  [40, "D+"],
  [30, "D"],
  [25, "D-"],
  [0, "F"],
];

/** Bonuses count only for a page whose penalties leave it at this or more. */
const MINIMUM_SCORE_FOR_EXTRA_CREDIT = 90;

const SIX_MONTHS = 15_552_000;

export function gradeFor(score: number): string {
  const floored = Math.max(score, 0);
  return GRADES.find(([least]) => floored >= least)?.[1] ?? "F";
}

/**
 * The headers Node keeps the first of when one is sent twice; it joins every other with ", ". The
 * Observatory reads headers as Node gives them (axios), so the grade does too.
 */
const FIRST_ONLY = new Set([
  "age",
  "authorization",
  "content-length",
  "content-type",
  "etag",
  "expires",
  "from",
  "host",
  "if-modified-since",
  "if-unmodified-since",
  "last-modified",
  "location",
  "max-forwards",
  "proxy-authorization",
  "referer",
  "retry-after",
  "server",
  "user-agent",
]);

/** A header's value as Node gives it: the first, or every value joined with ", ". */
function headerValue(answer: GradedAnswer, name: string): string | undefined {
  const values = answer.headers[name];
  if (values === undefined || values.length === 0) return undefined;
  return FIRST_ONLY.has(name) ? values[0] : values.join(", ");
}

type Policy = Map<string, Set<string>>;

const DANGEROUSLY_BROAD = new Set([
  "ftp:",
  "http:",
  "https:",
  "*",
  "http://*",
  "http://*.*",
  "https://*",
  "https://*.*",
]);
const UNSAFE_INLINE = new Set(["'unsafe-inline'", "data:"]);
const BROAD_OR_INLINE = new Set([...DANGEROUSLY_BROAD, ...UNSAFE_INLINE]);
const NONCES_AND_HASHES = ["'sha256-", "'sha384-", "'sha512-", "'nonce-"];
const PASSIVE_DIRECTIVES = new Set(["img-src", "media-src"]);
const SHORTEST_POLICY = "img-src".length - 1;

/** One policy, as `parseCsp` reads one: a directive twice (but a report's) makes it invalid. */
function parsePolicy(text: string): Policy | undefined {
  const clean = text.replaceAll(/[\r\n]/g, "").trim();
  if (clean.length < SHORTEST_POLICY) return undefined;
  const policy: Policy = new Map();
  for (const [name, ...sources] of clean.split(";").map((entry) => entry.trim().split(/\s+/))) {
    if (name === undefined || name === "") continue;
    const directive = name.toLowerCase();
    if (policy.has(directive)) {
      if (directive === "report-uri" || directive === "report-to") continue;
      return undefined;
    }
    const values = sources.map((source) => source.trim().toLowerCase());
    policy.set(
      directive,
      new Set(values.length === 0 && directive.endsWith("-src") ? ["'none'"] : values),
    );
  }
  return policy;
}

function intersects(sources: ReadonlySet<string>, set: ReadonlySet<string>): boolean {
  return [...sources].some((source) => set.has(source));
}

function insecure(source: string): boolean {
  return source.startsWith("http:") || source.startsWith("ftp:");
}

/** `contentSecurityPolicyTest`, for one policy sent in one header. */
function policyResult(policy: Policy, url: URL): string {
  const fallback = (directive: string): Set<string> =>
    new Set(policy.get(directive) ?? policy.get("default-src") ?? ["*"]);
  const scripts = fallback("script-src");
  const styles = fallback("style-src");
  const objects = fallback("object-src");
  for (const sources of [scripts, styles]) {
    if ([...sources].some((source) => NONCES_AND_HASHES.some((kind) => source.startsWith(kind)))) {
      sources.delete("'unsafe-inline'");
    }
  }
  if (scripts.has("'strict-dynamic'")) {
    throw new Error("The grade does not read 'strict-dynamic', which the site never sends");
  }
  const active = [
    ...[...policy]
      .filter(([directive]) => !PASSIVE_DIRECTIVES.has(directive) && directive !== "script-src")
      .flatMap(([, sources]) => [...sources]),
    ...scripts,
  ];
  const passive = [...PASSIVE_DIRECTIVES].flatMap((directive) => [
    ...(policy.get(directive) ?? policy.get("default-src") ?? []),
  ]);
  const secure = url.protocol === "https:";
  if (intersects(scripts, BROAD_OR_INLINE) || intersects(objects, DANGEROUSLY_BROAD)) {
    return "csp-implemented-with-unsafe-inline";
  }
  if (secure && active.some(insecure)) return "csp-implemented-with-insecure-scheme";
  if (scripts.has("'unsafe-eval'") || styles.has("'unsafe-eval'")) {
    return "csp-implemented-with-unsafe-eval";
  }
  if (secure && passive.some(insecure)) {
    return "csp-implemented-with-insecure-scheme-in-passive-content-only";
  }
  if (intersects(styles, BROAD_OR_INLINE)) {
    return "csp-implemented-with-unsafe-inline-in-style-src-only";
  }
  const defaults = policy.get("default-src");
  return defaults?.has("'none'") === true && defaults.size === 1
    ? "csp-implemented-with-no-unsafe-default-src-none"
    : "csp-implemented-with-no-unsafe";
}

const window = new Window({
  settings: {
    disableJavaScriptEvaluation: true,
    disableJavaScriptFileLoading: true,
    disableCSSFileLoading: true,
  },
});

function documentOf(html: string): Document {
  return new window.DOMParser().parseFromString(html, "text/html") as unknown as Document;
}

const ONE_POLICY =
  "The grade reads one policy, in one header: combining several is not implemented";

const STATED_AS_HEADER =
  "The grade reads a policy in the page only where it is the header's, but what a meta element may not carry";

/** What the Observatory weeds out of a policy in a `<meta>` (`cspParser.js`). */
const NOT_IN_META = ["frame-ancestors", "report-uri", "sandbox"];

/** Whether two parsed policies give the same directives with the same sources. */
function samePolicy(a: Policy, b: Policy): boolean {
  return (
    a.size === b.size &&
    [...a].every(([directive, sources]) => {
      const other = b.get(directive);
      return other?.size === sources.size && [...sources].every((source) => other.has(source));
    })
  );
}

/**
 * The page's one policy, or none; undefined when it cannot be read. The Observatory reads a policy
 * in the page's `<meta>` with the header's, keeping of each directive the sources both give, and
 * `frame-ancestors` from the header alone (`tests/csp.js`): a page that states its header's policy,
 * but what a meta element may not carry, scores as the header does, and is read so. Any other
 * statement is refused.
 */
function thePolicy(responses: PageResponses, document: Document): Policy | null | undefined {
  const headers = responses.page.headers["content-security-policy"] ?? [];
  const policies = headers.flatMap((value) => value.split(",").map((part) => part.trim()));
  const stated = [...document.querySelectorAll("meta[http-equiv]")]
    .filter((meta) => meta.getAttribute("http-equiv")?.toLowerCase() === "content-security-policy")
    .map((meta) => meta.getAttribute("content") ?? "");
  if (policies.length > 1 || stated.length > 1) throw new Error(ONE_POLICY);
  const [text] = policies;
  const header = text === undefined ? null : parsePolicy(text);
  const [statedText] = stated;
  if (statedText === undefined) return header;
  const inPage = parsePolicy(statedText);
  if (header === null || header === undefined || inPage === undefined) {
    throw new Error(STATED_AS_HEADER);
  }
  const headerInPage = new Map(header);
  for (const directive of NOT_IN_META) {
    headerInPage.delete(directive);
    inPage.delete(directive);
  }
  if (!samePolicy(headerInPage, inPage)) throw new Error(STATED_AS_HEADER);
  return header;
}

function contentSecurityPolicy(
  responses: PageResponses,
  policy: Policy | null | undefined,
): string {
  if (policy === undefined) return "csp-header-invalid";
  if (policy === null) {
    return headerValue(responses.page, "content-security-policy-report-only") === undefined
      ? "csp-not-implemented"
      : "csp-not-implemented-but-reporting-enabled";
  }
  return policyResult(policy, responses.url);
}

function cookies({ page }: PageResponses): string {
  if (page.headers["set-cookie"] !== undefined) {
    throw new Error(
      "The page sets a cookie: the grade does not judge cookies, which the site never sets",
    );
  }
  return "cookies-not-found";
}

// The parts of a structured field (RFC 8941) the grade reads, each matched at one place
// (sticky) by one quantifier over one class, so that reading a field takes time in proportion to it.
const FIELD_TOKEN = /[A-Za-z*][!#$%&'*+.^_`|~0-9A-Za-z:/-]*/y;
const FIELD_KEY = /[a-z*][a-z0-9_.*-]*/y;
// RFC 8941's bare items: a string (printable ASCII, `"` and `\` escaped), an integer, a decimal,
// a token, a byte sequence and a boolean. Each alternative starts with a different character or
// ends where the next cannot go on, so none is read two ways.
const FIELD_QUOTED = /"(?:[\x20\x21\x23-\x5B\x5D-\x7E]|\\["\\])*"/y;
const FIELD_UNQUOTED =
  /(?:-?\d{1,12}\.\d{1,3}|-?\d{1,15}|[A-Za-z*][!#$%&'*+.^_`|~0-9A-Za-z:/-]*|:[A-Za-z0-9+/=]*:|\?[01])(?=;|$)/y;
const PARAMETER_SPACE = / */y;

/** The end of what `pattern` matches at `at` in `text`, or -1 when it matches nothing there. */
function matchedTo(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : -1;
}

/** The end of a parameter (`;`, a key, and an optional `=value`) at `at`, or -1. */
function parameterTo(text: string, at: number): number {
  if (text[at] !== ";") return -1;
  const key = matchedTo(FIELD_KEY, text, matchedTo(PARAMETER_SPACE, text, at + 1));
  if (key === -1 || text[key] !== "=") return key;
  const value = key + 1;
  return text[value] === '"'
    ? matchedTo(FIELD_QUOTED, text, value)
    : matchedTo(FIELD_UNQUOTED, text, value);
}

/**
 * A structured field's token (RFC 8941), with any parameters after it; otherwise null. As a strict
 * parser reads them: a parameter's `;` follows what is before it directly, only spaces come after
 * it, and its value is a bare item.
 */
export function structuredFieldToken(value: string): string | null {
  const text = value.trim();
  const tokenEnd = matchedTo(FIELD_TOKEN, text, 0);
  if (tokenEnd === -1) return null;
  for (let at = tokenEnd; at < text.length;) {
    at = parameterTo(text, at);
    if (at === -1) return null;
  }
  return text.slice(0, tokenEnd);
}

function openerOrEmbedder(
  answer: GradedAnswer,
  header: string,
  prefix: string,
  policies: Readonly<Record<string, string>>,
): string {
  const values = answer.headers[header] ?? [];
  if (values.length > 1) return `${prefix}-header-invalid`;
  const [value] = values;
  if (value === undefined) return `${prefix}-not-implemented`;
  return policies[structuredFieldToken(value.slice(0, 1024)) ?? ""] ?? `${prefix}-header-invalid`;
}

function crossOriginEmbedderPolicy({ page }: PageResponses): string {
  return openerOrEmbedder(page, "cross-origin-embedder-policy", "coep", {
    "require-corp": "coep-implemented-with-require-corp",
    credentialless: "coep-implemented-with-credentialless",
    "unsafe-none": "coep-implemented-with-unsafe-none",
  });
}

function crossOriginOpenerPolicy({ page }: PageResponses): string {
  return openerOrEmbedder(page, "cross-origin-opener-policy", "coop", {
    "same-origin": "coop-implemented-with-same-origin",
    "same-origin-allow-popups": "coop-implemented-with-same-origin-allow-popups",
    "noopener-allow-popups": "coop-implemented-with-noopener-allow-popups",
    "unsafe-none": "coop-implemented-with-unsafe-none",
  });
}

function crossOriginResourceSharing({ cors }: PageResponses): string {
  const allowed = headerValue(cors, "access-control-allow-origin");
  if (allowed === undefined) return "cross-origin-resource-sharing-not-implemented";
  if (allowed.trim().toLowerCase() === "*") {
    return "cross-origin-resource-sharing-implemented-with-public-access";
  }
  const credentials = headerValue(cors, "access-control-allow-credentials");
  return allowed === CORS_ORIGIN && credentials?.toLowerCase().trim() === "true"
    ? "cross-origin-resource-sharing-implemented-with-universal-access"
    : "cross-origin-resource-sharing-implemented-with-restricted-access";
}

function redirection({ redirects }: PageResponses): string {
  const [start, next] = redirects;
  const last = redirects.at(-1);
  if (start === undefined || next === undefined || last === undefined) return "redirection-missing";
  if (last.protocol !== "https:") return "redirection-not-to-https";
  if (next.protocol === "http:") return "redirection-not-to-https-on-initial-redirection";
  if (start.protocol === "http:" && start.hostname !== next.hostname) {
    return "redirection-off-host-from-http";
  }
  return "redirection-to-https";
}

const PRIVATE_REFERRERS = [
  "no-referrer",
  "same-origin",
  "strict-origin",
  "strict-origin-when-cross-origin",
];
const UNSAFE_REFERRERS = [
  "origin",
  "origin-when-cross-origin",
  "unsafe-url",
  "no-referrer-when-downgrade",
];

function referrerPolicy({ page }: PageResponses): string {
  const values = page.headers["referrer-policy"] ?? [];
  if (values.length === 0) return "referrer-policy-not-implemented";
  const known = values
    .join(", ")
    .split(",")
    .map((value) => value.toLowerCase().trim())
    .filter((value) => PRIVATE_REFERRERS.includes(value) || UNSAFE_REFERRERS.includes(value));
  const policy = known.at(-1) ?? "";
  if (PRIVATE_REFERRERS.includes(policy)) return "referrer-policy-private";
  return UNSAFE_REFERRERS.includes(policy)
    ? "referrer-policy-unsafe"
    : "referrer-policy-header-invalid";
}

function strictTransportSecurity({ page }: PageResponses): string {
  const value = headerValue(page, "strict-transport-security");
  if (value === undefined) return "hsts-not-implemented";
  const text = value.slice(0, 1024);
  if (text.includes(",")) return "hsts-header-invalid";
  const maxAge = text
    .split(";")
    .map((part) => part.trim().toLowerCase())
    .find((part) => part.startsWith("max-age="));
  if (maxAge === undefined) return "hsts-header-invalid";
  // As the Observatory reads it: a max-age that is not a number is not under six months.
  const seconds = Number.parseInt(maxAge.slice("max-age=".length, 128), 10);
  return seconds < SIX_MONTHS
    ? "hsts-implemented-max-age-less-than-six-months"
    : "hsts-implemented-max-age-at-least-six-months";
}

const HTML_TYPES = new Set(["text/html", "application/xhtml+xml"]);

/** A script's address is the site's own when it names neither a scheme nor a host. */
function onTheSite(source: string): boolean {
  return !source.startsWith("//") && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(source);
}

function subresourceIntegrity(responses: PageResponses, document: Document): string {
  const type = (headerValue(responses.page, "content-type") ?? "").split(";", 1)[0] ?? "";
  if (type !== "" && !HTML_TYPES.has(type)) return "sri-not-implemented-response-not-html";
  const scripts = [...document.querySelectorAll("script")];
  if (scripts.length === 0) return "sri-not-implemented-but-no-scripts-loaded";
  const secure = responses.url.protocol === "https:";
  let integrity = false;
  for (const script of scripts) {
    const source = script.getAttribute("src");
    if (source === null || source === "") continue;
    if (!onTheSite(source)) {
      throw new Error(`${source} is not an address on the site: the grade judges no other origin`);
    }
    if (script.getAttribute("integrity") && secure) integrity = true;
  }
  return integrity
    ? "sri-implemented-and-all-scripts-loaded-securely"
    : "sri-not-implemented-but-all-scripts-loaded-from-secure-origin";
}

function xContentTypeOptions({ page }: PageResponses): string {
  const value = headerValue(page, "x-content-type-options");
  if (value === undefined) return "x-content-type-options-not-implemented";
  return value.slice(0, 256).trim().toLowerCase() === "nosniff"
    ? "x-content-type-options-nosniff"
    : "x-content-type-options-header-invalid";
}

function xFrameOptions({ page }: PageResponses, policy: Policy | null | undefined): string {
  if (policy?.has("frame-ancestors") === true) return "x-frame-options-implemented-via-csp";
  const value = headerValue(page, "x-frame-options")?.slice(0, 1024).trim().toLowerCase();
  if (value === undefined) return "x-frame-options-not-implemented";
  if (value === "deny" || value === "sameorigin") return "x-frame-options-sameorigin-or-deny";
  return value.startsWith("allow-from")
    ? "x-frame-options-allow-from-origin"
    : "x-frame-options-header-invalid";
}

function crossOriginResourcePolicy({ page }: PageResponses): string {
  const value = (page.headers["cross-origin-resource-policy"] ?? []).join(", ");
  if (value === "") return "corp-not-implemented";
  const policies: Readonly<Record<string, string>> = {
    "same-site": "corp-implemented-with-same-site",
    "same-origin": "corp-implemented-with-same-origin",
    "cross-origin": "corp-implemented-with-cross-origin",
  };
  return policies[value.slice(0, 256).trim().toLowerCase()] ?? "corp-header-invalid";
}

/**
 * A page's grade: each test's result in the Observatory's order, then the score, which is 100 less
 * every penalty, plus every bonus when the penalties leave 90 or more (`analyzeScan`).
 */
export function gradePage(responses: PageResponses): Grade {
  const document = documentOf(responses.page.body);
  const policy = thePolicy(responses, document);
  const outcomes: readonly (readonly [string, string])[] = [
    ["content-security-policy", contentSecurityPolicy(responses, policy)],
    ["cookies", cookies(responses)],
    ["cross-origin-embedder-policy", crossOriginEmbedderPolicy(responses)],
    ["cross-origin-opener-policy", crossOriginOpenerPolicy(responses)],
    ["cross-origin-resource-sharing", crossOriginResourceSharing(responses)],
    ["redirection", redirection(responses)],
    ["referrer-policy", referrerPolicy(responses)],
    ["strict-transport-security", strictTransportSecurity(responses)],
    ["subresource-integrity", subresourceIntegrity(responses, document)],
    ["x-content-type-options", xContentTypeOptions(responses)],
    ["x-frame-options", xFrameOptions(responses, policy)],
    ["cross-origin-resource-policy", crossOriginResourcePolicy(responses)],
  ];
  const results = outcomes.map(([test, result]) => ({
    test,
    result,
    modifier: MODIFIERS[result] ?? 0,
  }));
  const penalties = results.reduce((sum, { modifier }) => sum + Math.min(modifier, 0), 100);
  const withBonuses = results.reduce((sum, { modifier }) => sum + modifier, 100);
  const score = penalties >= MINIMUM_SCORE_FOR_EXTRA_CREDIT ? withBonuses : penalties;
  return { score, grade: gradeFor(score), results };
}
