import { SANDBOX_FRAME_PAGE, accountRoutes } from "../src/routes.ts";
import type { Budget } from "./evaluate.ts";
import { NOT_FOUND_REQUEST, NO_BACKEND } from "./targets.ts";

/**
 * What a page may not exceed on Lighthouse's mobile profile (README, "The budgets"). The four scores
 * are 95 or above everywhere and are never loosened for a page: an audit a page cannot pass is
 * excluded by name below, with its reason, instead. Accessibility, best practices, SEO, the bytes
 * and the requests are held in every one of a page's five runs; the times in their median.
 *
 * The bytes and the requests are a little over the most any page measured, which does not vary
 * between runs, transferred as gzip compresses them (README, "Served as deployed"): the bytes about
 * 1% over, rounded up to the hundred, from every page measured in full Chromium, or where they were
 * when that would raise them, as no limit is raised but for a feature the page shows, by that
 * formula, with the reason in the page's entry (the test's RAISED_FOR). The times vary
 * with the machine (README, "How steady it is"): the largest contentful paint, which the simulated
 * connection decides, is 1354 ms to within a few on nearly every run and a frame or more later in
 * a few; the total blocking time, which the speed of the machine decides, is up to about 200 ms in
 * a page's median. So they are 2.5 s, the limit Lighthouse itself gives a good paint, and 300 ms:
 * past either, the performance score is below its own floor.
 */
export const DEFAULT_BUDGET: Budget = {
  scores: { performance: 0.95, accessibility: 0.95, "best-practices": 0.95, seo: 0.95 },
  largestContentfulPaintMs: 2_500,
  totalBlockingTimeMs: 300,
  cumulativeLayoutShift: 0.02,
  // The most of any page without limits of its own: 133,778 (/, in every layout) and 19,199.
  javascriptBytes: 135_200,
  cssBytes: 19_400,
  // The site names the fonts of the visitor's machine and loads no file, and draws no image.
  fontBytes: 0,
  imageBytes: 0,
  // The page's HTML: 43,699 at the most (/variations/), its import map and its policy among it.
  documentBytes: 43_900,
  requestCount: 55,
};

/** What a page is given over the default, and why. The scores cannot be: they are the floor. */
export interface PageBudget {
  readonly reason: string;
  readonly limits: Partial<Omit<Budget, "scores">>;
}

/**
 * The sandbox's page holds its preview frame, a document of its own in an opaque origin, whose
 * requests the page's load counts: the client build's entry and the sandbox's code again, and the
 * tokens again with the frame's own stylesheet. The frame asks for them anonymously, from its opaque
 * origin, and the browser keeps what such a document loads apart from what the page loaded, so they
 * are transferred again, from any host, cached or not.
 */
const SANDBOX_FRAME_LOAD =
  "The page loads its preview frame, whose scripts and stylesheets are counted with the page's: ";

const BRAND_CHUNKS =
  "The page's examples run the brand components, whose code is loaded for them: ";

/** The style every page of the shell loads: the tokens, the site's and the table cards'. */
const SHELL_STYLE = "19,199 bytes";

/**
 * The account's pages load one stylesheet of their own besides the tokens, the site's and the table
 * cards' (assets/account.css): the rules of the forms only they draw, which every other page would
 * load from the site's own.
 */
const ACCOUNT_STYLE: PageBudget = {
  reason:
    "The page draws the account's own forms (issue 89): asking for the confirmation link again, " +
    "and adding, renaming and removing a property with its key. Their rules are a stylesheet only " +
    `the account's pages load (assets/account.css): 20,132 bytes of style in every run, over the ` +
    `${SHELL_STYLE} of every page of the shell.`,
  limits: { cssBytes: 20_400 },
};

export const PAGE_BUDGETS: Readonly<Record<string, PageBudget>> = {
  "/account/sign-in/": ACCOUNT_STYLE,
  "/account/register/": ACCOUNT_STYLE,
  "/account/reset/": ACCOUNT_STYLE,
  "/account/email/": ACCOUNT_STYLE,
  "/account/": ACCOUNT_STYLE,
  "/account/properties/": ACCOUNT_STYLE,
  "/dashboard/": ACCOUNT_STYLE,
  [`${NO_BACKEND}/account/sign-in/`]: ACCOUNT_STYLE,
  "/sandbox/identity/": {
    reason:
      "The page runs the identity demo, whose flows and requests load the identity client: " +
      "143,545 bytes of JavaScript in every run when its limit was set, 144,104 since the profile " +
      "looks the change of address up again, over the 133,778 of any page without limits of " +
      "its own; its limit was raised by the formula for the change of address and account " +
      "deletion in idg-profile (issue 89), which the demo's profile shows. It loads a stylesheet " +
      "of its own besides the tokens, the site's and the table cards' (assets/demo.css, 5,617 " +
      `bytes, 1,156 as gzip): 20,793 bytes of style, over the ${SHELL_STYLE} ` +
      "of every other page. The table cards' file is linked by every page of the shell " +
      "(checks/built-site.test.ts), and a rule added to the site's own stylesheet would be loaded " +
      "by every page, so the page keeps its own.",
    limits: { javascriptBytes: 145_000, cssBytes: 21_100 },
  },
  "/sandbox/tracking/": {
    reason:
      "The page runs the tracking demo, whose state and requests load the tracking client: " +
      "142,078 bytes of JavaScript in every run. It loads one stylesheet of its own besides the " +
      "tokens, the site's and the table cards' (assets/tracking-demo.css, 7,326 bytes: the " +
      "identity demo's rules, 5,617, then the page's own, in one file built when the page is " +
      `prerendered): 21,001 bytes of style, over the ${SHELL_STYLE} of every other page. The shared ` +
      "rules are not in the site's own stylesheet, which every page loads.",
    limits: { javascriptBytes: 143_100, cssBytes: 21_300 },
  },
  "/sandbox/brand/": {
    reason:
      "The page draws the logo, with the library's card, alert, progress bar, stat and badges: " +
      "168,359 bytes of JavaScript in every run. The brand generator, the editor and the session " +
      "that holds them are not part of that: they are loaded when a visitor asks for the editor, " +
      "the export or the colours of the saved kit, and cost nothing before. It loads one " +
      "stylesheet of its own besides the tokens, the site's and the table cards' " +
      "(assets/brand-demo.css, 13,163 bytes: the demo pages' shared rules, the page's own and the " +
      "example kit's theme as the brand package emits it, in one file built when the page is " +
      "prerendered): 22,176 bytes of style in every run.",
    limits: { javascriptBytes: 168_700, cssBytes: 22_400 },
  },
  "/sandbox/": {
    reason:
      `${SANDBOX_FRAME_LOAD}166,798 bytes of JavaScript and 30,488 of style in every run, ` +
      "the frame's included, and its document with the page's: 93,654 bytes, the page holding " +
      "the catalogue of every component the sandbox previews and the frame a catalogue of its own. " +
      "Its document's limit was raised by the formula for the change of address and account " +
      "deletion in idg-profile (issue 89), whose parts, events and keyboard the catalogue describes.",
    limits: { javascriptBytes: 168_100, cssBytes: 30_800, documentBytes: 94_600 },
  },
  "/components/idg-brand-editor/": {
    reason: `${BRAND_CHUNKS}182,536 bytes of JavaScript in every run, with the export's page the most.`,
    limits: { javascriptBytes: 183_400 },
  },
  "/components/idg-brand-export/": {
    reason: `${BRAND_CHUNKS}182,536 bytes of JavaScript in every run, with the editor's page the most.`,
    limits: { javascriptBytes: 183_400 },
  },
  "/components/idg-brand-guidelines/": {
    reason: `${BRAND_CHUNKS}155,974 bytes of JavaScript in every run.`,
    limits: { javascriptBytes: 156_300 },
  },
  "/components/idg-brand-logo/": {
    reason: `${BRAND_CHUNKS}155,974 bytes of JavaScript in every run.`,
    limits: { javascriptBytes: 156_300 },
  },
  "/components/idg-brand-swatches/": {
    reason: `${BRAND_CHUNKS}155,974 bytes of JavaScript in every run.`,
    limits: { javascriptBytes: 156_300 },
  },
  "/components/idg-profile/": {
    reason:
      "The page's example draws the profile, whose code is loaded for it: 135,420 bytes of " +
      "JavaScript in every run when its limit was set, 135,979 since it looks the change of " +
      "address up again, over the 133,778 of any page without limits of its own. Its limit " +
      "was raised by the formula for the change of address and account deletion in idg-profile " +
      "(issue 89), the parts of the profile the page documents.",
    limits: { javascriptBytes: 136_800 },
  },
};

/** An audit left out of the score of the pages it names, and why. */
export interface Exclusion {
  readonly audit: string;
  readonly pages: readonly string[];
  readonly reason: string;
}

/** The 404 page, in both builds. */
const NOT_FOUND_PAGES = [NOT_FOUND_REQUEST, `${NO_BACKEND}${NOT_FOUND_REQUEST}`];

/**
 * The pages that ask not to be indexed: the account's, which are one visitor's, the sandbox's
 * preview frame, which is drawn inside the sandbox's page, and the 404 page.
 */
const NOINDEX_PAGES = [
  ...accountRoutes().map((route) => route.path as string),
  `${NO_BACKEND}/account/sign-in/`,
  SANDBOX_FRAME_PAGE.path,
  ...NOT_FOUND_PAGES,
];

export const EXCLUSIONS: readonly Exclusion[] = [
  {
    audit: "is-crawlable",
    pages: NOINDEX_PAGES,
    reason:
      "These pages ask not to be indexed (noindex in the page, and X-Robots-Tag for the account's): they are one visitor's, the frame the sandbox draws its previews in, or an error. The audit fails every page that asks that.",
  },
  {
    audit: "http-status-code",
    pages: NOT_FOUND_PAGES,
    reason:
      "The server answers an address the site does not have with the 404 page and status 404, as the audit says a page should not be answered.",
  },
];

export function budgetFor(page: string): Budget {
  return { ...DEFAULT_BUDGET, ...PAGE_BUDGETS[page]?.limits };
}

export function excludedAuditsFor(page: string): string[] {
  return EXCLUSIONS.filter((exclusion) => exclusion.pages.includes(page)).map(
    (exclusion) => exclusion.audit,
  );
}
