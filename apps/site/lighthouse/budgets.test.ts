import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStaticServer } from "../scripts/static-server.ts";
import { pageFile } from "../src/routes.ts";
import { CATEGORIES } from "./summary.ts";
import {
  DEFAULT_BUDGET,
  EXCLUSIONS,
  PAGE_BUDGETS,
  budgetFor,
  excludedAuditsFor,
} from "./budgets.ts";
import { NOT_FOUND_REQUEST, targets } from "./targets.ts";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const IDS = targets().map((target) => target.id);

function fileOf(id: string): string {
  const path = id.replace(/^no-backend:/, "");
  return path === NOT_FOUND_REQUEST ? "404.html" : pageFile(path.split("?")[0] as `/${string}`);
}

describe("the budgets", () => {
  it("hold every category's score at 95 or above for every page, whatever else a page is given", () => {
    for (const id of IDS) {
      for (const category of CATEGORIES) {
        expect(budgetFor(id).scores[category], `${id} ${category}`).toBeGreaterThanOrEqual(0.95);
      }
    }
    expect(DEFAULT_BUDGET.scores).toEqual({
      performance: 0.95,
      accessibility: 0.95,
      "best-practices": 0.95,
      seo: 0.95,
    });
    expect(DEFAULT_BUDGET.cumulativeLayoutShift).toBeLessThanOrEqual(0.02);
  });

  it("are the ones the README gives", () => {
    expect(DEFAULT_BUDGET).toEqual({
      scores: { performance: 0.95, accessibility: 0.95, "best-practices": 0.95, seo: 0.95 },
      largestContentfulPaintMs: 2_500,
      totalBlockingTimeMs: 300,
      cumulativeLayoutShift: 0.02,
      javascriptBytes: 135_300,
      cssBytes: 28_300,
      fontBytes: 0,
      imageBytes: 0,
      documentBytes: 43_900,
      requestCount: 55,
    });
  });

  it("name only pages that are measured, each given its own limits on top of the default, with a reason", () => {
    for (const [page, { reason, limits }] of Object.entries(PAGE_BUDGETS)) {
      expect(IDS, `${page} has a budget but is not measured`).toContain(page);
      expect(reason.length, `${page} has no reason`).toBeGreaterThan(20);
      expect(Object.keys(limits).length, `${page} changes nothing`).toBeGreaterThan(0);
      expect(Object.keys(limits), `${page} loosens a score`).not.toContain("scores");
    }
  });

  it("give a page its own limits and every other the default", () => {
    expect(budgetFor("/components/idg-brand-editor/")).toEqual({
      ...DEFAULT_BUDGET,
      javascriptBytes: 183_400,
    });
    expect(budgetFor("/sandbox/")).toEqual({
      ...DEFAULT_BUDGET,
      javascriptBytes: 168_200,
      cssBytes: 40_000,
      documentBytes: 93_500,
    });
    expect(budgetFor("/sandbox/frame/")).toEqual(DEFAULT_BUDGET);
    expect(budgetFor("/")).toEqual(DEFAULT_BUDGET);
    expect(budgetFor("/components/idg-button/")).toEqual(DEFAULT_BUDGET);
  });

  // The most each page measured, in full Chromium over five runs (the bytes are the same in every
  // run): the pages with limits of their own, then the most of every other page.
  const MEASURED: Readonly<
    Record<string, { javascriptBytes: number; cssBytes: number; documentBytes: number }>
  > = {
    default: { javascriptBytes: 133_868, cssBytes: 27_986, documentBytes: 43_373 },
    "/sandbox/": { javascriptBytes: 166_508, cssBytes: 39_521, documentBytes: 92_529 },
    "/sandbox/brand/": { javascriptBytes: 166_983, cssBytes: 30_953, documentBytes: 35_952 },
    "/sandbox/identity/": { javascriptBytes: 139_437, cssBytes: 29_576, documentBytes: 25_787 },
    "/sandbox/tracking/": { javascriptBytes: 141_662, cssBytes: 29_784, documentBytes: 33_070 },
    "/components/idg-brand-editor/": {
      javascriptBytes: 181_506,
      cssBytes: 27_986,
      documentBytes: 37_854,
    },
    "/components/idg-brand-export/": {
      javascriptBytes: 181_506,
      cssBytes: 27_986,
      documentBytes: 30_264,
    },
    "/components/idg-brand-guidelines/": {
      javascriptBytes: 154_689,
      cssBytes: 27_986,
      documentBytes: 30_065,
    },
    "/components/idg-brand-logo/": {
      javascriptBytes: 154_689,
      cssBytes: 27_986,
      documentBytes: 28_325,
    },
    "/components/idg-brand-swatches/": {
      javascriptBytes: 154_689,
      cssBytes: 27_986,
      documentBytes: 28_480,
    },
  };

  // The limits before the client build's chunks were named by their bytes, which naming them so
  // was not to raise (issue 143): each page's JavaScript and style may cost no more than then.
  const BEFORE: Readonly<Record<string, { javascriptBytes: number; cssBytes: number }>> = {
    default: { javascriptBytes: 135_300, cssBytes: 28_300 },
    "/sandbox/": { javascriptBytes: 168_300, cssBytes: 40_000 },
    "/sandbox/brand/": { javascriptBytes: 168_700, cssBytes: 31_300 },
    "/sandbox/identity/": { javascriptBytes: 140_900, cssBytes: 29_900 },
    "/sandbox/tracking/": { javascriptBytes: 143_100, cssBytes: 30_100 },
    "/components/idg-brand-editor/": { javascriptBytes: 183_400, cssBytes: 28_300 },
    "/components/idg-brand-export/": { javascriptBytes: 183_400, cssBytes: 28_300 },
    "/components/idg-brand-guidelines/": { javascriptBytes: 156_300, cssBytes: 28_300 },
    "/components/idg-brand-logo/": { javascriptBytes: 156_300, cssBytes: 28_300 },
    "/components/idg-brand-swatches/": { javascriptBytes: 156_300, cssBytes: 28_300 },
  };

  it.each(Object.entries(BEFORE))(
    "allow %s no more JavaScript or style than before the chunks were named by their bytes",
    (page, before) => {
      const budget = page === "default" ? DEFAULT_BUDGET : budgetFor(page);
      expect(budget.javascriptBytes).toBeLessThanOrEqual(before.javascriptBytes);
      expect(budget.cssBytes).toBeLessThanOrEqual(before.cssBytes);
    },
  );

  it.each(Object.entries(MEASURED))(
    "hold %s to a little over the most it measured: about 1%, rounded up to the hundred",
    (page, measured) => {
      const budget = page === "default" ? DEFAULT_BUDGET : budgetFor(page);
      for (const limit of ["javascriptBytes", "cssBytes", "documentBytes"] as const) {
        expect(budget[limit], `${page} ${limit}`).toBe(
          Math.max(
            Math.ceil((measured[limit] * 1.01) / 100) * 100,
            page === "default" ? 0 : DEFAULT_BUDGET[limit],
          ),
        );
      }
    },
  );

  it("give no page a limit of its own but those it measured over the default", () => {
    expect(Object.keys(PAGE_BUDGETS).sort()).toEqual(
      Object.keys(MEASURED)
        .filter((page) => page !== "default")
        .sort(),
    );
  });

  it("never allow a page more than the default of anything it does not name", () => {
    for (const { limits } of Object.values(PAGE_BUDGETS)) {
      for (const [limit, value] of Object.entries(limits)) {
        expect(value, limit).toBeGreaterThan(DEFAULT_BUDGET[limit as keyof typeof limits]);
      }
    }
  });

  it("never let a page exceed the default layout shift of 0.02", () => {
    for (const id of IDS) expect(budgetFor(id).cumulativeLayoutShift).toBeLessThanOrEqual(0.02);
  });
});

describe("the exclusions", () => {
  it("each name an audit, a reason and pages that are measured, none twice", () => {
    for (const { audit, reason, pages } of EXCLUSIONS) {
      expect(audit).toMatch(/^[a-z-]+$/);
      expect(reason.length, `${audit} has no reason`).toBeGreaterThan(20);
      expect(pages.length, `${audit} excludes no page`).toBeGreaterThan(0);
      expect(new Set(pages).size).toBe(pages.length);
      for (const page of pages) expect(IDS, `${audit} excludes ${page}`).toContain(page);
    }
    const pairs = EXCLUSIONS.map((exclusion) => exclusion.audit);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it("are looked up by page: a page is given the audits that name it and no other", () => {
    expect(excludedAuditsFor("/account/")).toEqual(["is-crawlable"]);
    expect(excludedAuditsFor(NOT_FOUND_REQUEST)).toEqual(["is-crawlable", "http-status-code"]);
    expect(excludedAuditsFor("no-backend:/no-such-page/")).toEqual([
      "is-crawlable",
      "http-status-code",
    ]);
    expect(excludedAuditsFor("no-backend:/account/sign-in/")).toEqual(["is-crawlable"]);
    expect(excludedAuditsFor("no-backend:/")).toEqual([]);
    expect(excludedAuditsFor("/")).toEqual([]);
  });

  it("leave out of is-crawlable exactly the pages that ask not to be indexed", () => {
    const noindex = IDS.filter((id) =>
      /<meta name="robots" content="[^"]*noindex/.test(
        readFileSync(`${WWW}/${fileOf(id)}`, "utf8"),
      ),
    );
    const excluded = EXCLUSIONS.find((exclusion) => exclusion.audit === "is-crawlable")?.pages;
    expect([...(excluded ?? [])].sort()).toEqual(noindex.sort());
  });

  describe("of the status code", () => {
    let origin: string;
    let close: () => void;

    beforeAll(async () => {
      const server = await startStaticServer(WWW, 0);
      origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
      close = () => server.close();
    });

    afterAll(() => {
      close();
    });

    it("leave out exactly the pages the server answers with another status than 200", async () => {
      const statuses = await Promise.all(
        targets().map(
          async (target) => [target.id, (await fetch(`${origin}${target.path}`)).status] as const,
        ),
      );
      const excluded = EXCLUSIONS.find(
        (exclusion) => exclusion.audit === "http-status-code",
      )?.pages;
      expect(
        statuses
          .filter(([, status]) => status !== 200)
          .map(([id]) => id)
          .sort(),
      ).toEqual([...(excluded ?? [])].sort());
    }, 30_000);
  });
});
