import { accountRoutes } from "../src/routes.ts";
import type { Budget } from "./evaluate.ts";
import { NOT_FOUND_REQUEST } from "./targets.ts";

/**
 * What a page may not exceed, measured as the median of three runs on Lighthouse's mobile profile
 * (README, "The budgets"). The four scores are 95 or above everywhere and are never loosened for a
 * page: an audit a page cannot pass is excluded by name below, with its reason, instead.
 *
 * The bytes and the requests are a little over the most any page measured, which does not vary
 * between runs. The two times vary, over 855 runs of the 95 pages (README, "How steady it is"):
 * the largest contentful paint, which the simulated connection decides, is 1354 ms to within 4 on
 * nearly every run, but a frame later (1.6 to 1.8 s) on some pages in some runs, and one run in a
 * hundred is past 2 s; the total blocking time, which the speed of the machine decides, is up to
 * 233 ms in a run and up to 197 between medians. So they are 2.5 s, the limit Lighthouse itself
 * gives a good paint, and 300 ms: past either, the performance score is below its own floor.
 * Everything is transferred bytes, compressed as a host sends them.
 */
export const DEFAULT_BUDGET: Budget = {
  scores: { performance: 0.95, accessibility: 0.95, "best-practices": 0.95, seo: 0.95 },
  largestContentfulPaintMs: 2_500,
  totalBlockingTimeMs: 300,
  cumulativeLayoutShift: 0.02,
  javascriptBytes: 290_000,
  cssBytes: 38_000,
  // The site names the fonts of the visitor's machine and loads no file, and draws no image.
  fontBytes: 0,
  imageBytes: 0,
  requestCount: 50,
};

/** What a page is given over the default, and why. The scores cannot be: they are the floor. */
export interface PageBudget {
  readonly reason: string;
  readonly limits: Partial<Omit<Budget, "scores">>;
}

const BRAND_CHUNKS =
  "The page's examples run the brand components, whose code is loaded for them: ";

export const PAGE_BUDGETS: Readonly<Record<string, PageBudget>> = {
  "/components/idg-brand-editor/": {
    reason: `${BRAND_CHUNKS}the editor is the largest, at 331 KB.`,
    limits: { javascriptBytes: 345_000 },
  },
  "/components/idg-brand-export/": {
    reason: `${BRAND_CHUNKS}the export is 313 KB.`,
    limits: { javascriptBytes: 328_000 },
  },
  "/components/idg-brand-guidelines/": {
    reason: `${BRAND_CHUNKS}the guidelines are 307 KB.`,
    limits: { javascriptBytes: 322_000 },
  },
  "/components/idg-brand-logo/": {
    reason: `${BRAND_CHUNKS}the logo is 298 KB.`,
    limits: { javascriptBytes: 313_000 },
  },
  "/components/idg-brand-swatches/": {
    reason: `${BRAND_CHUNKS}the swatches are 298 KB.`,
    limits: { javascriptBytes: 313_000 },
  },
  "backend:/": {
    reason:
      "The build with a backend asks the CMS who is signed in (a request and its preflight, twice) and draws the consent banner, whose code is loaded.",
    limits: { requestCount: 55 },
  },
  "backend:/identity/": {
    reason:
      "The build with a backend asks the CMS who is signed in (a request and its preflight, twice) and draws the consent banner, whose code is loaded.",
    limits: { requestCount: 55 },
  },
};

/** An audit left out of the score of the pages it names, and why. */
export interface Exclusion {
  readonly audit: string;
  readonly pages: readonly string[];
  readonly reason: string;
}

/** The pages that ask not to be indexed: the account's, which are one visitor's, and the 404 page. */
const NOINDEX_PAGES = [
  ...accountRoutes().flatMap((route) => [route.path as string, `backend:${route.path}`]),
  NOT_FOUND_REQUEST,
];

export const EXCLUSIONS: readonly Exclusion[] = [
  {
    audit: "is-crawlable",
    pages: NOINDEX_PAGES,
    reason:
      "These pages ask not to be indexed (noindex in the page, and X-Robots-Tag for the account's): they are one visitor's, or an error. The audit fails every page that asks that.",
  },
  {
    audit: "http-status-code",
    pages: [NOT_FOUND_REQUEST],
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
