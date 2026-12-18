import { createHash } from "node:crypto";
import { cmsBaseUrl } from "../src/account/backend.ts";

/** The file in `www` a deployment reads, to send exactly the headers the pages were built for. */
export const HEADERS_FILE = "_headers.json";

/**
 * The text of every `<style>` element of a rendered page, including those in declarative shadow
 * roots. Stencil's serialiser writes CSS that never holds `</style>`, so the text ends at the first.
 */
export function inlineStyles(html: string): string[] {
  return [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1] ?? "");
}

const START_TAG = /<[a-z][^\s/>]*(?:\s+[^\s=>/]+(?:="[^"]*")?)*\s*\/?>/gi;

/** The text of every `style` attribute in the page's start tags, in document order. */
export function styleAttributes(html: string): string[] {
  return [...html.matchAll(START_TAG)].flatMap((tag) =>
    [...tag[0].matchAll(/\sstyle="([^"]*)"/gi)].map((attribute) => attribute[1] ?? ""),
  );
}

const KNOWN_STYLE_ATTRIBUTE = /^--_offset: \d+px;$/;

/**
 * The style attributes that are not the one offset a component is known to write. Stripping is
 * safe for that one because the browser writes it again; anything else would lose a style
 * silently, so the prerender refuses it.
 */
export function unexpectedStyleAttributes(html: string): string[] {
  return styleAttributes(html).filter((text) => !KNOWN_STYLE_ATTRIBUTE.test(text));
}

/**
 * The page without its `style` attributes. A few components write a custom property to a surface
 * once they render, which the prerender serialises as an attribute the policy forbids. The browser
 * writes the same property again through the style object when the component loads, which the
 * policy allows, so nothing is lost but the attribute.
 */
export function withoutStyleAttributes(html: string): string {
  return html.replace(START_TAG, (tag) => tag.replace(/\sstyle="[^"]*"/gi, ""));
}

/**
 * What the prerender writes for a page: without its style attributes, once they are all the known
 * one. Any other is refused with the page and the attribute named, rather than lost silently.
 */
export function checkedWithoutStyleAttributes(file: string, rendered: string): string {
  const unexpected = unexpectedStyleAttributes(rendered);
  if (unexpected.length > 0) {
    throw new Error(`${file} has style attributes the build would drop: ${unexpected.join(" | ")}`);
  }
  return withoutStyleAttributes(rendered);
}

/**
 * Whether a rendered page holds the brand editor, whose file fields take a visitor's logo and draw it
 * through `idg-brand-logo` as a `data:` image, so that the page needs the logo policy. A logo of the
 * page's own markup cannot be a visitor's: only the editor reads one in.
 *
 * It reads the start tags of Stencil's serialisation of the page by `START_TAG`, not HTML at large,
 * and only to choose the looser policy: a tag it missed would leave the page the site's policy,
 * which draws no logo. The real guard is the built-site check (`checks/built-site.test.ts`), which
 * parses every built page and fails the build unless the pages served the logo policy are exactly
 * those that hold the editor.
 */
export function drawsVisitorsLogo(html: string): boolean {
  return [...html.matchAll(START_TAG)].some((tag) => /^<idg-brand-editor[\s/>]/i.test(tag[0]));
}

/** The CSP source that allows exactly this inline style. */
export function styleSource(css: string): string {
  return `'sha256-${createHash("sha256").update(css, "utf8").digest("base64")}'`;
}

/** The policy's source for the backend: its origin exactly, which a CSP source then names alone. */
function backendSource(origin: string): string {
  const base = cmsBaseUrl(origin);
  // The value is not printed: an address refused here may hold a token.
  if (!base.ok || base.url.origin !== origin) {
    throw new Error("The backend's address is not the origin of a backend");
  }
  return origin;
}

/** The CSP source that allows exactly this inline script. */
export function scriptSource(script: string): string {
  return `'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`;
}

/** The site's own scripts, and each inline script of the page's own head by its hash. */
function scriptSources(inlineScripts: readonly string[]): string {
  return ["script-src 'self'", ...[...new Set(inlineScripts.map(scriptSource))].sort()].join(" ");
}

function hashSources(styles: readonly string[]): string[] {
  return [...new Set(styles.map(styleSource))].sort();
}

export interface PolicyOptions {
  /** The page frames a page of the site's own origin: the sandbox's page, its preview frame. */
  readonly frames?: boolean;
  /** The page draws a brand's logo, which `idg-brand-logo` gives an `<img>` as a `data:` address. */
  readonly dataImages?: boolean;
  /** The inline scripts of the page's own head, each allowed by its hash: the sandbox's mark. */
  readonly inlineScripts?: readonly string[];
}

/**
 * The policy every page is served with. Scripts and stylesheets come from the site's own origin;
 * the only inline content is the components' styles in their declarative shadow roots, each
 * allowed by its hash. Nothing else may load, and Trusted Types are required, with no policy of the
 * page's own allowed, since neither the components nor the bootstrap script write HTML as a string.
 * A form may be sent to the site itself only. With a backend, the page may connect to its origin,
 * where the identity client, the dashboard and the tracker send their requests, and nowhere else:
 * the site's own origin has nothing to answer a script. A page that `frames` may hold a frame of the
 * site's own origin, which also keeps every navigation inside that frame on the site; the only page
 * of the site that lets itself be framed is the sandbox's preview frame (`previewFramePolicy`).
 *
 * A page that draws a brand's logo (`dataImages`) may also show images drawn from `data:`
 * addresses, as `idg-brand-logo` draws one, and nothing else is added. That gives no script and no
 * network reach: an SVG shown through `<img>` is drawn as a picture, in a document of its own that
 * runs no script and requests nothing, not even what it names by address (an image, a `<use>`, a
 * stylesheet, a font), and a `data:` address holds its picture, so showing it sends nothing.
 * The brand package's sanitiser stays the first defence: the component draws only text that is
 * exactly what the sanitiser returns, and the policy is the second.
 *
 * A page's inline scripts of its own (`inlineScripts`: every page's import map, and the sandbox's
 * mark) are allowed exactly as written, each named by its SHA-256 hash, as strictly as a file
 * checked by its integrity: a script of any other text, inline or in an attribute, is refused, and
 * nothing else is added.
 */
export function contentSecurityPolicy(
  styles: readonly string[],
  backendOrigin?: string,
  { frames = false, dataImages = false, inlineScripts = [] }: PolicyOptions = {},
): string {
  return [
    "default-src 'none'",
    scriptSources(inlineScripts),
    ["style-src 'self'", ...hashSources(styles)].join(" "),
    dataImages ? "img-src 'self' data:" : "img-src 'self'",
    ...(backendOrigin === undefined ? [] : [`connect-src ${backendSource(backendOrigin)}`]),
    ...(frames ? ["frame-src 'self'"] : []),
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join("; ");
}

/** The directives a policy stated in a page's own `<meta>` may not carry (CSP Level 3, 3.3). */
const NOT_IN_META = new Set(["frame-ancestors", "report-uri", "sandbox"]);

/**
 * The policy a page states in its own markup: the one it is served with, but for the directives a
 * meta element may not carry, which only the header gives. A host that drops the site's headers
 * still serves it, so a page refuses there what the header would have it refuse, framing aside;
 * where the header is sent, a browser enforces both, and the statement adds nothing it refuses.
 */
export function metaPolicy(policy: string): string {
  return policy
    .split("; ")
    .filter((directive) => !NOT_IN_META.has(directive.split(" ")[0] ?? ""))
    .join("; ");
}

/**
 * The policy of the sandbox's preview frame, stricter than the site's: it may run the site's own
 * scripts and styles, its import map and its own page's inline styles, by hash, show the site's own images and
 * images drawn from data, and nothing else: no request of its own (no `connect-src`), no form (`form-action 'none'`), no base,
 * no frame of its own, and only a page of the site may frame it. It runs in an opaque origin
 * (`sandbox="allow-scripts"`), where `'self'` still names the site's origin, the origin of its
 * address, in Chromium.
 *
 * `data:` images are allowed because a brand's logo is drawn as one (`idg-brand-logo`). An image
 * runs no script and, as SVG, loads nothing of its own, so it can do no more than be shown; and
 * the frame's document holds nothing of the visitor's to show.
 */
export function previewFramePolicy(
  styles: readonly string[],
  inlineScripts: readonly string[] = [],
): string {
  return [
    "default-src 'none'",
    scriptSources(inlineScripts),
    ["style-src 'self'", ...hashSources(styles)].join(" "),
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "require-trusted-types-for 'script'",
    "trusted-types 'none'",
  ].join("; ");
}

/**
 * How long a browser may keep the site on HTTPS alone: two years, the most any browser keeps. Neither
 * `includeSubDomains` nor `preload` is sent: both bind hosts beyond the site's own and cannot be taken
 * back quickly, so they are decided when the site goes live (README, "Going live").
 */
export const STRICT_TRANSPORT_SECURITY = "max-age=63072000";

/**
 * Every header a deployment sends with every page of the site. Only features that browsers know
 * are named in the permissions policy: an unknown one is logged as an error in the console.
 *
 * The integrity policy has a browser refuse any script a page loads without an integrity to check
 * it by, or as a request that is not CORS (where an integrity could not be checked): every page
 * gives one for each of its files (`scripts/subresource-integrity.ts`). It names scripts alone,
 * the one destination browsers enforce (README, "The policy": Chrome from 138 and Firefox from 145
 * by caniuse; Chromium 153 and 157 here refuse a script without one and say `style` is not
 * supported); a stylesheet is still checked by the integrity its link gives.
 */
export function securityHeaders(policy: string): Readonly<Record<string, string>> {
  return {
    "Content-Security-Policy": policy,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Integrity-Policy": "blocked-destinations=(script)",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
    "Referrer-Policy": "same-origin",
    "Strict-Transport-Security": STRICT_TRANSPORT_SECURITY,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  };
}

/**
 * What every response that is not a page is sent with: a script, a stylesheet, a picture, a text
 * file, a redirect. A policy governs a document, so a page's (with every inline style's hash, about
 * 3.5 KB) is of no use on a script or a stylesheet, whose response a browser transfers for every
 * file a page loads; and an opener policy or a frame option is about a document too. Such a file is
 * still a document when it is opened by itself (an SVG picture, the sitemap), so it is sent with a
 * policy under which it may run, load and be framed by nothing.
 */
export function assetHeaders(): Readonly<Record<string, string>> {
  return {
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "same-origin",
    "Strict-Transport-Security": STRICT_TRANSPORT_SECURITY,
    "X-Content-Type-Options": "nosniff",
  };
}

/**
 * Every response may be kept, but is asked for again before it is used (a page, a stylesheet and
 * the client build's entry keep their names from one build to the next); a chunk of the client
 * build is kept for a year without asking, since it is named by the bytes it is served with
 * (`scripts/content-names.ts`).
 */
const REVALIDATED: Readonly<Record<string, string>> = { "Cache-Control": "no-cache" };
const IMMUTABLE: Readonly<Record<string, string>> = {
  "Cache-Control": "max-age=31536000, immutable",
};

/** What a page drawn for one visitor is served with, beside every response's headers. */
const PRIVATE_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
};

/**
 * The sandbox's files and their policies: the page that frames the preview, the preview frame, and
 * every file the frame loads (the client build and the stylesheets it links).
 */
export interface SandboxFiles {
  readonly page: string;
  readonly pagePolicy: string;
  readonly frame: string;
  readonly framePolicy: string;
  readonly frameAssets: readonly string[];
  /** The sandbox's sample pictures, which the frame's previews show. */
  readonly samplePictures: readonly string[];
}

/**
 * What the preview frame needs to show a sample picture: an image is asked for without CORS, so
 * from its opaque origin the site's `Cross-Origin-Resource-Policy: same-origin` would refuse it.
 * These pictures alone, public samples the same for every visitor, may be shown by any origin.
 */
const SAMPLE_PICTURE_HEADERS: Readonly<Record<string, string>> = {
  "Cross-Origin-Resource-Policy": "cross-origin",
};

/**
 * What the preview frame needs to load a file of the site. The frame runs in an opaque origin, so
 * each script and stylesheet it loads is a cross-origin request (`Origin: null`, in CORS mode, with
 * no credentials), which the response must allow. Any origin may read these files, which are the
 * site's public build and send no cookie or credential (`Access-Control-Allow-Credentials` is
 * never sent); `Cross-Origin-Resource-Policy: same-origin` stays, so no other origin can embed them
 * without CORS.
 */
const FRAME_ASSET_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
};

/**
 * The preview frame's own headers: its policy in place of the site's, framing by the site itself
 * (`X-Frame-Options: SAMEORIGIN` for a browser that reads only that), and kept out of search engines.
 */
function frameHeaders(policy: string): Readonly<Record<string, string>> {
  return {
    "Content-Security-Policy": policy,
    "X-Frame-Options": "SAMEORIGIN",
    "X-Robots-Tag": "noindex",
  };
}

/** The pages that draw a brand's logo, and the policy they are served with in place of the site's. */
export interface LogoPages {
  readonly files: readonly string[];
  readonly policy: string;
}

/**
 * The pages that read their address before the first paint, with a script inlined into their head,
 * and the policy that allows it, given in place of the site's.
 */
export interface MarkedPages {
  readonly files: readonly string[];
  readonly policy: string;
}

/**
 * `_headers.json`: the headers of every page (`headers`), of every other response (`assets`), and
 * those added for each file named.
 */
export interface HeadersFile {
  readonly headers: Readonly<Record<string, string>>;
  readonly assets: Readonly<Record<string, string>>;
  readonly files: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/**
 * The headers of the response that serves a file (by its path in `www`): a page's, or every other
 * response's, then the file's own in place of any of the same name.
 */
export function responseHeaders(file: HeadersFile, path: string): Readonly<Record<string, string>> {
  return { ...(path.endsWith(".html") ? file.headers : file.assets), ...file.files[path] };
}

/**
 * The headers file a deployment reads: every page carries `headers`, every other response
 * `assets`, and the response that serves one of `files` (by its path in `www`, whatever address
 * asked for it) carries its headers too. A chunk named by the bytes it is served with
 * (`immutableFiles`, `scripts/content-names.ts`) may be kept for a year. The account's pages are one visitor's, so no cache keeps them and no search engine lists them.
 * A page whose address carries a secret (the reset's code, until the page takes it out) sends no
 * referrer, so the requests for its own scripts and styles do not carry the address either. The
 * sandbox's page and preview frame are sent with their own policies, and the files the frame loads
 * allow its opaque origin to read them. A page that draws a brand's logo is sent with the policy given
 * for it (`logoPages`), and no other page is; so is a page that marks its root from its address before
 * the first paint (`markedPages`), with a policy that allows that script. A file's header takes the place of the header of the same
 * name that every response carries: a deployment must replace it, never send both (two policies
 * would both apply, and the site's `frame-ancestors 'none'` would refuse the frame).
 */
export function headersFile(
  policy: string,
  privateFiles: readonly string[],
  secretAddressFiles: readonly string[] = [],
  sandbox?: SandboxFiles,
  logoPages?: LogoPages,
  immutableFiles: readonly string[] = [],
  markedPages?: MarkedPages,
): HeadersFile {
  const secret = new Set(secretAddressFiles);
  type Entry = readonly [string, Readonly<Record<string, string>>];
  const privateEntries = privateFiles.map((file): Entry => [
    file,
    secret.has(file)
      ? { ...PRIVATE_PAGE_HEADERS, "Referrer-Policy": "no-referrer" }
      : PRIVATE_PAGE_HEADERS,
  ]);
  const sandboxEntries: readonly Entry[] =
    sandbox === undefined
      ? []
      : [
          [sandbox.page, { "Content-Security-Policy": sandbox.pagePolicy }],
          [sandbox.frame, frameHeaders(sandbox.framePolicy)],
          ...sandbox.frameAssets.map((file): Entry => [file, FRAME_ASSET_HEADERS]),
          ...sandbox.samplePictures.map((file): Entry => [file, SAMPLE_PICTURE_HEADERS]),
        ];
  const logoEntries: readonly Entry[] =
    logoPages === undefined
      ? []
      : logoPages.files.map((file): Entry => [
          file,
          { "Content-Security-Policy": logoPages.policy },
        ]);
  const markedEntries: readonly Entry[] =
    markedPages === undefined
      ? []
      : markedPages.files.map((file): Entry => [
          file,
          { "Content-Security-Policy": markedPages.policy },
        ]);
  const immutableEntries = immutableFiles.map((file): Entry => [file, IMMUTABLE]);
  const files: Record<string, Readonly<Record<string, string>>> = {};
  for (const [file, headers] of [
    ...privateEntries,
    ...sandboxEntries,
    ...logoEntries,
    ...markedEntries,
    ...immutableEntries,
  ]) {
    files[file] = { ...files[file], ...headers };
  }
  return {
    headers: { ...securityHeaders(policy), ...REVALIDATED },
    assets: { ...assetHeaders(), ...REVALIDATED },
    files,
  };
}
