import { describe, expect, it } from "vitest";
import { makeReport } from "./report-fixtures.ts";
import { withRobotsTxt } from "./robots-txt.ts";

const BLOCKED = {
  score: 0,
  scoreDisplayMode: "binary",
  explanation:
    "Fetch of robots.txt failed: Protocol error (Network.loadNetworkResource): Protocol error (Network.loadNetworkResource): CSP violation",
};

const VALID = "User-agent: *\nAllow: /\n\nSitemap: https://identgineer.example/sitemap.xml\n";

describe("the robots.txt audit under the site's policy", () => {
  it("is judged by Lighthouse's own check of the file the server sends, when the policy stopped it fetching the file", () => {
    const report = withRobotsTxt(makeReport({ audits: { "robots-txt": BLOCKED } }), {
      status: 200,
      content: VALID,
    });
    expect(report.audits["robots-txt"]).toEqual({ score: 1, scoreDisplayMode: "binary" });
    expect(report.categories.seo?.score).toBe(1);
  });

  it("fails a file Lighthouse finds invalid, and the SEO score falls with it", () => {
    const report = withRobotsTxt(makeReport({ audits: { "robots-txt": BLOCKED } }), {
      status: 200,
      content: "User-agent: *\nAllow: nothing\n",
    });
    expect(report.audits["robots-txt"]?.score).toBe(0);
    expect(report.categories.seo?.score).toBeCloseTo(6 / 7);
  });

  it("is not applicable when the server has no robots.txt, as Lighthouse takes it, and the score does not change", () => {
    const report = withRobotsTxt(makeReport({ audits: { "robots-txt": BLOCKED } }), {
      status: 404,
      content: "missing",
    });
    expect(report.audits["robots-txt"]).toEqual({ score: null, scoreDisplayMode: "notApplicable" });
    expect(report.categories.seo?.score).toBe(1);
  });

  it("fails a file whose request the server failed with an error of its own", () => {
    const report = withRobotsTxt(makeReport({ audits: { "robots-txt": BLOCKED } }), {
      status: 500,
      content: "",
    });
    expect(report.audits["robots-txt"]?.score).toBe(0);
  });

  it("leaves the audit alone when Lighthouse fetched the file itself", () => {
    const own = makeReport({ audits: { "robots-txt": { score: 1 } } });
    expect(withRobotsTxt(own, { status: 200, content: "Disallow: nothing" })).toBe(own);
  });

  it("leaves the audit alone when it failed for another reason than the fetch", () => {
    const invalid = makeReport({
      audits: { "robots-txt": { score: 0, explanation: "Line 2 is not valid" } },
    });
    expect(withRobotsTxt(invalid, { status: 200, content: VALID })).toBe(invalid);
  });

  it("refuses a report that has no robots.txt audit", () => {
    expect(() =>
      withRobotsTxt(makeReport({ audits: { "robots-txt": null } }), {
        status: 200,
        content: VALID,
      }),
    ).toThrow('The report has no audit "robots-txt"');
  });
});
