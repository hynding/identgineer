import RobotsTxtAudit from "lighthouse/core/audits/seo/robots-txt.js";
import {
  weightedAudits,
  scoreWithout,
  type LighthouseReport,
  type ReportAudit,
} from "./summary.ts";

/** The robots.txt the server answered with. */
export interface RobotsTxtResponse {
  readonly status: number;
  readonly content: string;
}

/** Lighthouse's check of a robots.txt, which needs no browser: a function of the file it is given. */
const robotsTxtAudit = RobotsTxtAudit as unknown as {
  audit: (artifacts: { RobotsTxt: RobotsTxtResponse }) => {
    readonly score: number;
    readonly notApplicable?: boolean;
  };
};

const AUDIT = "robots-txt";

/** What Lighthouse says when the page's policy stops it fetching the file from inside the page. */
const FETCH_FAILED = "Fetch of robots.txt failed";

/**
 * The report with the robots.txt audit as it would be had Lighthouse been able to fetch the file.
 * Lighthouse fetches it from inside the page, which the site's policy forbids (`default-src 'none'`
 * allows no connection), and the policy is not relaxed to let it. The file the server sends is
 * given to Lighthouse's own check instead, so the audit still judges the real file. A report in
 * which the audit ran, or failed for any other reason, is left as it is.
 */
export function withRobotsTxt(
  report: LighthouseReport,
  robots: RobotsTxtResponse,
): LighthouseReport {
  const audit = report.audits[AUDIT];
  if (audit === undefined) throw new Error(`The report has no audit "${AUDIT}"`);
  if (audit.explanation?.startsWith(FETCH_FAILED) !== true) return report;
  const product = robotsTxtAudit.audit({ RobotsTxt: robots });
  const replacement: ReportAudit = {
    score: product.notApplicable === true ? null : product.score,
    scoreDisplayMode: product.notApplicable === true ? "notApplicable" : "binary",
  };
  const audits = { ...report.audits, [AUDIT]: replacement };
  const categories = Object.fromEntries(
    Object.entries(report.categories).map(([id, category]) => [
      id,
      category.auditRefs.some((ref) => ref.id === AUDIT)
        ? { ...category, score: scoreWithout(weightedAudits({ ...report, audits }, id), []) }
        : category,
    ]),
  );
  return { ...report, audits, categories };
}
