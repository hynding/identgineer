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
  "/sandbox/": {
    reason: `${SANDBOX_FRAME_LOAD}60 KB of style in all, the frame's 15 KB of it. The variation bar and the preview width added 174 bytes (61,977 to 62,151: a container for the bar's controls, the stage's sideways scroll and its focus ring), so the limit went from 62,000 to 62,175, the 24 bytes over the measurement that it had before.`,
    limits: { cssBytes: 62_175 },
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
