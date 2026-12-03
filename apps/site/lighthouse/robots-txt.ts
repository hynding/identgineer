import IsCrawlableAudit from "lighthouse/core/audits/seo/is-crawlable.js";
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

/**
 * Lighthouse's check that the page may be crawled, which reads the robots.txt besides the page's
 * own directives: run again on the artifacts the run gathered, with the file the server sends.
 */
const isCrawlableAudit = IsCrawlableAudit as unknown as {
  audit: (
    artifacts: Readonly<Record<string, unknown>> & { RobotsTxt: RobotsTxtResponse },
    context: { computedCache: Map<string, unknown>; settings: Record<string, never> },
  ) => Promise<{ readonly score: number }>;
};

/**
 * Whether Lighthouse's own `is-crawlable` passes the page given `robots`, from the artifacts the run
 * gathered (`result.artifacts`): 1 when some crawler may index it, 0 when none may.
 */
export async function crawlableWith(
  artifacts: Readonly<Record<string, unknown>>,
  robots: RobotsTxtResponse,
): Promise<number> {
  const product = await isCrawlableAudit.audit(
    { ...artifacts, RobotsTxt: robots },
    { computedCache: new Map(), settings: {} },
  );
  return product.score;
}

const AUDIT = "robots-txt";
const CRAWLABLE = "is-crawlable";

/** What Lighthouse says when the page's policy stops it fetching the file from inside the page. */
const FETCH_FAILED = "Fetch of robots.txt failed";

/**
 * The report with the robots.txt audits as they would be had Lighthouse been able to fetch the
 * file. Lighthouse fetches it from inside the page, which the site's policy forbids
 * (`default-src 'none'` allows no connection), and the policy is not relaxed to let it. The file the
 * server sends is given to Lighthouse's own checks instead, so both still judge the real file:
 * `robots-txt`, whether it is valid, and `is-crawlable`, whose score `crawlable` is, worked out by
 * `crawlableWith` from the run's artifacts and the file. A report that ended in an error, or in
 * which the audit ran or failed for any other reason, is left as it is.
 */
export function withRobotsTxt(
  report: LighthouseReport,
  robots: RobotsTxtResponse,
  crawlable: number,
): LighthouseReport {
  if (report.runtimeError !== undefined) return report;
  const audit = report.audits[AUDIT];
  if (audit === undefined) throw new Error(`The report has no audit "${AUDIT}"`);
  if (audit.explanation?.startsWith(FETCH_FAILED) !== true) return report;
  const product = robotsTxtAudit.audit({ RobotsTxt: robots });
  const replacement: ReportAudit = {
    score: product.notApplicable === true ? null : product.score,
    scoreDisplayMode: product.notApplicable === true ? "notApplicable" : "binary",
  };
  const audits = {
    ...report.audits,
    [AUDIT]: replacement,
    [CRAWLABLE]: { score: crawlable, scoreDisplayMode: "binary" },
  };
  const categories = Object.fromEntries(
    Object.entries(report.categories).map(([id, category]) => [
      id,
      category.auditRefs.some((ref) => ref.id === AUDIT || ref.id === CRAWLABLE)
        ? { ...category, score: scoreWithout(weightedAudits({ ...report, audits }, id), []) }
        : category,
    ]),
  );
  return { ...report, audits, categories };
}
