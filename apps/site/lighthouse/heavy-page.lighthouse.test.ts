import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeCalibrations, disturbed } from "./calibration.ts";
import { chromiumPath } from "./chromium-path.ts";
import { measureOnce } from "./measure.ts";
import type { Budget } from "./evaluate.ts";
import { RUNS } from "./evaluate.ts";
import { main } from "./run.ts";

/** Budgets like the site's own (`budgets.ts`), which the heavy page is made to break most of. */
const BUDGET: Budget = {
  scores: { performance: 0.95, accessibility: 0.95, "best-practices": 0.95, seo: 0.95 },
  largestContentfulPaintMs: 2_500,
  totalBlockingTimeMs: 300,
  cumulativeLayoutShift: 0.02,
  javascriptBytes: 300_000,
  cssBytes: 60_000,
  fontBytes: 0,
  imageBytes: 0,
  documentBytes: 30_000,
  requestCount: 60,
};

/** Text that does not compress, the same on every run: base64 of the hashes of a counter. */
function incompressible(length: number): string {
  let text = "";
  for (let counter = 0; text.length < length; counter += 1) {
    text += createHash("sha256").update(String(counter)).digest("base64");
  }
  return text.slice(0, length).replace(/[+/=]/g, "x");
}

const IMAGES = 70;

/**
 * A page that is heavy on purpose, and wrong: a megabyte of blocking script that then keeps the
 * main thread busy, a large blocking stylesheet, dozens of images without a text alternative or a
 * size, no description, a large document, and a request to a host outside the machine. It is not part of the site.
 */
function writeHeavySite(root: string): void {
  writeFileSync(join(root, "_headers.json"), JSON.stringify({ headers: {}, files: {} }));
  writeFileSync(join(root, "404.html"), "<!doctype html><title>missing</title>");
  writeFileSync(join(root, "robots.txt"), "User-agent: *\nAllow: /\n");
  writeFileSync(
    join(root, "heavy.js"),
    `var payload = "${incompressible(1_200_000)}";\naddEventListener("load", function () { var until = Date.now() + 1500; while (Date.now() < until) { payload.length; } });\n`,
  );
  writeFileSync(join(root, "heavy.css"), `/* ${incompressible(200_000)} */\nbody{margin:0}\n`);
  mkdirSync(join(root, "images"));
  for (let image = 0; image < IMAGES; image += 1) {
    writeFileSync(
      join(root, "images", `${String(image)}.svg`),
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#${String(image % 10)}${String(image % 7)}${String(image % 5)}"/></svg>`,
    );
  }
  const images = Array.from(
    { length: IMAGES },
    (_, image) => `<img src="/images/${String(image)}.svg">`,
  ).join("");
  writeFileSync(
    join(root, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Heavy</title><link rel="stylesheet" href="/heavy.css"><link rel="stylesheet" href="https://fonts.example/inter.css"><script src="/heavy.js"></script></head><body><h1>Heavy</h1>${images}<!-- ${incompressible(100_000)} --></body></html>`,
  );
}

/**
 * The calibrations the run judged the page's last measurement by, as it kept them, unrounded: the log
 * rounds them, and a value just over the limit would read as one at it.
 */
function keptCalibrations(reports: string): number[] {
  const kept = JSON.parse(readFileSync(join(reports, "measurements.json"), "utf8")) as {
    pages: { page: string; calibrations: number[] }[];
  };
  return kept.pages.find(({ page }) => page === "/")?.calibrations ?? [];
}

describe("a page that is heavy on purpose, measured by the run as CI runs it", () => {
  let root: string;
  let code: number;
  const said: string[] = [];

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "idg-heavy-"));
    const www = join(root, "www");
    mkdirSync(www);
    writeHeavySite(www);
    writeFileSync(join(root, "summary.md"), "");
    const chromePath = chromiumPath();
    code = await main(["--out", join(root, "reports")], {
      www,
      targets: () => [{ id: "/", path: "/", build: "default" }],
      shardTargets: () => [],
      budgetFor: () => BUDGET,
      excludedAuditsFor: () => [],
      measureOnce: (url) => measureOnce(url, chromePath),
      calibrated: true,
      env: { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: join(root, "summary.md") },
      log: (line) => said.push(line),
      error: (line) => said.push(`stderr: ${line}`),
    });
  }, 600_000);

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("ends with 1, so the job fails", () => {
    expect(code).toBe(1);
  });

  it("names each broken budget with the page, the value and the budget, in every run where it does not depend on the machine's speed", () => {
    const ways = [
      /^stderr: \/: a request to https:\/\/fonts\.example\/inter\.css is not to a local server \(http:\/\/127\.0\.0\.1:\d+\)$/,
      /^stderr: \/: accessibility score \d+(\.\d+)? is below the budget of 95 in every run$/,
      /^stderr: \/: SEO score \d+(\.\d+)? is below the budget of 95 in every run$/,
      /^stderr: \/: JavaScript \d+ bytes is over the budget of 300000 bytes in every run$/,
      /^stderr: \/: CSS \d+ bytes is over the budget of 60000 bytes in every run$/,
      /^stderr: \/: images \d+ bytes is over the budget of 0 bytes in every run$/,
      /^stderr: \/: documents \d+ bytes is over the budget of 30000 bytes in every run$/,
      /^stderr: \/: 74 requests is over the budget of 60 requests in every run$/,
      /^stderr: \/: performance score \d+(\.\d+)? is below the budget of 95$/,
      /^stderr: \/: largest contentful paint \d+(\.\d+)? ms is over the budget of 2500 ms$/,
      /^stderr: \/: total blocking time \d+(\.\d+)? ms is over the budget of 300 ms$/,
    ];
    // A loaded machine adds the run's own verdict on it, the same one any failing page gets
    // then; it says nothing of the page, so the test asks for it exactly when the calibrations
    // the run judged the page by were over the limit, and for nothing more.
    const calibrations = keptCalibrations(join(root, "reports"));
    expect(calibrations).toHaveLength(RUNS + 1);
    const verdict = disturbed(calibrations)
      ? [
          `stderr: /: the machine was too slow or busy to measure by: ${describeCalibrations(calibrations)}`,
        ]
      : [];
    const broken = said.filter((line) => line.startsWith("stderr: /: "));
    expect(broken).toHaveLength(ways.length + verdict.length);
    ways.forEach((way, index) => {
      expect(broken[index]).toMatch(way);
    });
    expect(broken.slice(ways.length)).toEqual(verdict);
    expect(
      said.filter((line) => line.startsWith("::error title=Lighthouse budget::/: ")),
    ).toHaveLength(broken.length);
    expect(said.at(-1 - broken.length)).toBe(`${String(broken.length)} budgets broken.`);
  });

  it("is measured once, as what it broke does not depend on the machine, with a calibration before and after each pass", () => {
    expect(said.filter((line) => line.startsWith("Pass "))).toEqual(
      Array.from({ length: RUNS }, (_, index) => `Pass ${String(index + 1)} of 5 over 1 pages`),
    );
    expect(said.filter((line) => line.startsWith("Measurement 2"))).toEqual([]);
    const calibration = said.find((line) => line.startsWith("Measurement 1: "));
    expect(calibration).toMatch(
      /^Measurement 1: the calibration page's main-thread work was( \d+){6} ms \(usually 440 to 860, at most 1100\)$/,
    );
  });
});
