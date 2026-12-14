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
 * between runs, transferred as gzip compresses them (README, "Served as deployed"). The times vary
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
  javascriptBytes: 295_000,
  cssBytes: 40_000,
  // The site names the fonts of the visitor's machine and loads no file, and draws no image.
  fontBytes: 0,
  imageBytes: 0,
  requestCount: 55,
};

/** What a page is given over the default, and why. The scores cannot be: they are the floor. */
export interface PageBudget {
  readonly reason: string;
  readonly limits: Partial<Omit<Budget, "scores">>;
}

/**
 * The sandbox's page holds its preview frame, a document of its own in an opaque origin, whose
 * requests the page's load counts: the client build's entry and the sandbox's code again (49 KB,
 * which the page's script is within the default with), and the tokens again with the frame's own
 * stylesheet (16 KB). The frame asks for them anonymously, from its opaque origin, and the browser
 * keeps what such a document loads apart from what the page loaded, so they are transferred again,
 * from any host, cached or not.
 */
const SANDBOX_FRAME_LOAD =
  "The page loads its preview frame, whose stylesheets are counted with the page's: ";

const BRAND_CHUNKS =
  "The page's examples run the brand components, whose code is loaded for them: ";

export const PAGE_BUDGETS: Readonly<Record<string, PageBudget>> = {
  "/sandbox/identity/": {
    reason:
      "The page loads a stylesheet of its own besides the tokens, the site's and the table cards' " +
      "(assets/demo.css, 5,596 bytes, 1,161 as gzip). Each file is transferred with the " +
      "response headers a page has (about 4 KB when this was measured, before files other than pages " +
      "were given short headers of their own), so the fourth cost 5.4 KB over the three's " +
      "38.5 KB: 43,892 bytes in every run (JavaScript 265,307, within the default). The table " +
      "cards' file is linked by every page of the shell (checks/built-site.test.ts), and a rule " +
      "added to the site's own stylesheet would be loaded by every page, so the page keeps its own.",
    limits: { cssBytes: 44_000 },
  },
  "/sandbox/tracking/": {
    reason:
      "The page loads one stylesheet of its own besides the tokens, the site's and the table cards' " +
      "(assets/tracking-demo.css, 7,305 bytes: the identity demo's rules, 5,596, then the page's " +
      "own, in one file built when the page is prerendered). Each file is transferred with the " +
      "response headers a page has (about 4 KB when this was measured, before files other than pages " +
      "were given short headers of their own), so the fourth cost 5.6 KB over the three's " +
      "38.5 KB: 44,100 bytes in every run (JavaScript 274,624, within the default). The shared " +
      "rules are not in the site's own stylesheet, which every page loads.",
    limits: { cssBytes: 44_200 },
  },
  "/sandbox/brand/": {
    reason:
      "The page draws the logo, with the library's card, alert, progress bar, stat and badges: " +
      "295,112 bytes of JavaScript in every run, which is 112 over the default. The brand " +
      "generator, the editor (343 KB, the largest of the brand components) and the session that " +
      "holds them are not part of that: they are loaded when a visitor asks for the editor, the " +
      "export or the colours of the saved kit, and cost nothing before. It loads one stylesheet " +
      "of its own besides the tokens, the site's and the table cards' (assets/brand-demo.css, " +
      "13,018 bytes: the demo pages' shared rules, the page's own and the example kit's theme as " +
      "the brand package emits it, in one file built when the page is prerendered): 45,269 bytes " +
      "of style in every run, with the response headers the site sends on each file.",
    limits: { javascriptBytes: 295_300, cssBytes: 45_300 },
  },
  "/sandbox/": {
    reason: `${SANDBOX_FRAME_LOAD}60 KB of style in all, the frame's 15 KB of it.`,
    limits: { cssBytes: 62_000 },
  },
  "/components/idg-brand-editor/": {
    reason: `${BRAND_CHUNKS}the editor is the largest, at 343 KB.`,
    limits: { javascriptBytes: 353_000 },
  },
  "/components/idg-brand-export/": {
    reason: `${BRAND_CHUNKS}the export is 324 KB.`,
    limits: { javascriptBytes: 334_000 },
  },
  "/components/idg-brand-guidelines/": {
    reason: `${BRAND_CHUNKS}the guidelines are 316 KB.`,
    limits: { javascriptBytes: 326_000 },
  },
  "/components/idg-brand-logo/": {
    reason: `${BRAND_CHUNKS}the logo is 307 KB.`,
    limits: { javascriptBytes: 317_000 },
  },
  "/components/idg-brand-swatches/": {
    reason: `${BRAND_CHUNKS}the swatches are 307 KB.`,
    limits: { javascriptBytes: 317_000 },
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
