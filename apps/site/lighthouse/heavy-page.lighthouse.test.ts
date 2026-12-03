import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromiumPath } from "./chromium-path.ts";
import type { Budget } from "./evaluate.ts";
import { measurePages, type MeasureResult } from "./measure-pages.ts";

/** The budgets of the site's pages as they are, which the heavy page is held to. */
const BUDGET: Budget = {
  scores: { performance: 0.95, accessibility: 0.95, "best-practices": 0.95, seo: 0.95 },
  largestContentfulPaintMs: 2_500,
  totalBlockingTimeMs: 300,
  cumulativeLayoutShift: 0.02,
  javascriptBytes: 300_000,
  cssBytes: 60_000,
  fontBytes: 0,
  imageBytes: 0,
  requestCount: 60,
};

/** Text that does not compress, the same on every run: a sequence of a fixed generator. */
function incompressible(length: number): string {
  let state = 12345;
  let text = "";
  for (let index = 0; index < length; index += 1) {
    state = (state * 1103515245 + 12345) % 2147483648;
    text += String.fromCharCode(97 + ((state >> 16) % 26));
  }
  return text;
}

const IMAGES = 70;

/**
 * A page that is heavy on purpose, and wrong: a megabyte of blocking script that then keeps the
 * main thread busy, a large blocking stylesheet, dozens of images without a text alternative or a
 * size, no description, and a request to a host outside the machine. It is not part of the site.
 */
function writeHeavySite(root: string): void {
  writeFileSync(join(root, "_headers.json"), JSON.stringify({ headers: {}, files: {} }));
  writeFileSync(join(root, "404.html"), "<!doctype html><title>missing</title>");
  writeFileSync(join(root, "robots.txt"), "User-agent: *\nAllow: /\n");
  writeFileSync(
    join(root, "heavy.js"),
    `var payload = "${incompressible(1_200_000)}";\nvar until = Date.now() + 1500; while (Date.now() < until) { payload.length; }\n`,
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
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Heavy</title><link rel="stylesheet" href="/heavy.css"><link rel="stylesheet" href="https://fonts.example/inter.css"><script src="/heavy.js"></script></head><body><h1>Heavy</h1>${images}</body></html>`,
  );
}

describe("a page that is heavy on purpose", () => {
  let root: string;
  let result: MeasureResult;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "idg-heavy-"));
    writeHeavySite(root);
    result = await measurePages({
      www: root,
      pages: [{ id: "/", path: "/", build: "default" }],
      chromePath: chromiumPath(),
      budgetFor: () => BUDGET,
      excludedAuditsFor: () => [],
    });
  }, 300_000);

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("breaks the budgets, so the job fails: each way is named with the page, the value and the budget", () => {
    console.log(result.violations.join("\n"));
    expect(result.violations).toEqual([]);
  });
});
