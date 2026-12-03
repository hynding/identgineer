import { request } from "node:http";
import { launch } from "chrome-launcher";
import lighthouse from "lighthouse";
import { crawlableWith, withRobotsTxt, type RobotsTxtResponse } from "./robots-txt.ts";
import { retryTransient } from "./transient.ts";
import { CATEGORIES, summarise, type LighthouseReport, type RunSummary } from "./summary.ts";

/**
 * Lighthouse's default for a phone on a slow 4G connection, written out so that nothing about the
 * throttling depends on a default a newer version may change: the page is loaded once without
 * throttling and the load is then simulated on this connection and a CPU four times slower.
 */
const SETTINGS = {
  formFactor: "mobile",
  screenEmulation: {
    mobile: true,
    width: 412,
    height: 823,
    deviceScaleFactor: 1.75,
    disabled: false,
  },
  throttlingMethod: "simulate",
  throttling: {
    rttMs: 150,
    throughputKbps: 1638.4,
    requestLatencyMs: 562.5,
    downloadThroughputKbps: 1474.56,
    uploadThroughputKbps: 675,
    cpuSlowdownMultiplier: 4,
  },
  logLevel: "error",
  // The 404 page is served with status 404; the status code audit still judges every other page.
  ignoreStatusCode: true,
} as const;

/**
 * Chromium's flags. Nothing but the local server may be reached: every name but 127.0.0.1 fails to
 * resolve and no proxy is used, so a request that would leave the machine fails instead (and is
 * reported, as every request is checked too).
 */
const CHROME_FLAGS = [
  "--headless=new",
  "--no-sandbox",
  "--disable-gpu",
  "--disable-dev-shm-usage",
  "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
  // A proxy in the environment (a runner's) resolves names on its side, where the rule above does
  // not reach, and would carry the browser's own connections and a page's out of the machine.
  "--no-proxy-server",
];

/** A run takes seconds; one that takes this long is stuck, and fails instead of hanging the job. */
const RUN_TIMEOUT_MS = 180_000;

/** One run's report, as Lighthouse wrote it, in both forms. */
export interface RunReport {
  readonly summary: RunSummary;
  readonly json: string;
  readonly html: string;
}

function fetchRobotsTxt(origin: string): Promise<RobotsTxtResponse> {
  return new Promise((resolve, reject) => {
    request(new URL("/robots.txt", origin), (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        resolve({
          status: response.statusCode ?? 0,
          content: Buffer.concat(chunks).toString("utf8"),
        });
      });
    })
      .on("error", reject)
      .end();
  });
}

function withTimeout<T>(work: Promise<T>, url: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Lighthouse took more than ${String(RUN_TIMEOUT_MS / 1000)} s on ${url}`));
    }, RUN_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

async function attemptOnce(url: string, chromePath: string): Promise<RunReport> {
  const chrome = await launch({ chromePath, chromeFlags: CHROME_FLAGS, handleSIGINT: false });
  try {
    const result = await withTimeout(
      lighthouse(url, {
        ...SETTINGS,
        output: ["json", "html"],
        onlyCategories: [...CATEGORIES],
        port: chrome.port,
      }),
      url,
    );
    if (result === undefined) throw new Error(`Lighthouse gave no result for ${url}`);
    const [json, html] = result.report as string[];
    if (json === undefined || html === undefined)
      throw new Error(`Lighthouse wrote no report for ${url}`);
    const robots = await fetchRobotsTxt(new URL(url).origin);
    const crawlable = await crawlableWith(
      result.artifacts as unknown as Readonly<Record<string, unknown>>,
      robots,
    );
    const report = withRobotsTxt(result.lhr as unknown as LighthouseReport, robots, crawlable);
    return { summary: summarise(report), json, html };
  } finally {
    chrome.kill();
  }
}

/**
 * Measures a page once, in a Chromium of its own that is closed afterwards. A run the browser did
 * not record is made again (see `retryTransient`) and the retry is said on the error stream.
 */
export function measureOnce(url: string, chromePath: string): Promise<RunReport> {
  return retryTransient(
    () => attemptOnce(url, chromePath),
    (error) => {
      console.error(`${url}: ${error.message}; measuring again`);
    },
  );
}
