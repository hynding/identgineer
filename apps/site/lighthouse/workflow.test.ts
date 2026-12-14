import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SHARDS } from "./targets.ts";

const WORKFLOW = readFileSync(
  fileURLToPath(new URL("../../../.github/workflows/ci.yml", import.meta.url)),
  "utf8",
);

/** The text of the job that measures the pages: from its name to the next job, or the end. */
function lighthouseJob(): string {
  const start = WORKFLOW.indexOf("\n  lighthouse:\n");
  expect(start, "the workflow has no lighthouse job").toBeGreaterThan(-1);
  const rest = WORKFLOW.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe("the Lighthouse job", () => {
  it("runs one job for each shard of pages, so every page is measured", () => {
    const matrix = /shard: \[([^\]]*)\]/.exec(lighthouseJob());
    const named = (matrix?.[1] ?? "").split(",").map((shard) => shard.trim().replace(/"/g, ""));
    expect(named).toEqual([...SHARDS]);
  });

  it("measures the shard its matrix entry names, on the build, with Playwright's Chromium", () => {
    const job = lighthouseJob();
    expect(job).toContain(
      "run: pnpm --filter @identgineer/site lighthouse --shard ${{ matrix.shard }}",
    );
    expect(job).toContain('run: pnpm --filter "@identgineer/site..." build');
  });

  it("installs the browser, and the system packages only when it does not start, before the build", () => {
    const job = lighthouseJob();
    const install =
      '\n      - uses: ./.github/actions/install-browser\n        with:\n          package: "@identgineer/site"\n          with-deps: "false"\n';
    const packages =
      "\n      - run: pnpm --filter @identgineer/site exec node lighthouse/chromium-starts.ts || pnpm --filter @identgineer/site exec playwright install-deps chromium\n";
    expect(job).toContain(install);
    expect(job).toContain(packages);
    expect(job).not.toContain("--with-deps");
    expect(job.indexOf(install)).toBeLessThan(job.indexOf(packages));
    expect(job.indexOf(packages)).toBeLessThan(job.indexOf("build\n"));
  });

  it("runs the heavy page that must fail in the first shard, before the shard's pages", () => {
    const job = lighthouseJob();
    const heavy =
      "\n      - if: matrix.shard == '1'\n        run: pnpm --filter @identgineer/site test:lighthouse\n";
    expect(job).toContain(heavy);
    expect(job.indexOf(heavy)).toBeLessThan(
      job.indexOf("run: pnpm --filter @identgineer/site lighthouse --shard"),
    );
    expect(SHARDS[0]).toBe("1");
  });

  it("keeps the reports as workflow artifacts, also when a budget is broken", () => {
    const job = lighthouseJob();
    expect(job).toContain("- if: always()\n        uses: actions/upload-artifact@");
    expect(job).toContain("path: apps/site/lighthouse-reports");
    expect(job).toContain("name: lighthouse-reports-${{ matrix.shard }}");
  });

  it("gives a shard room for a second measurement of every one of its pages before it is stopped", () => {
    expect(lighthouseJob()).toContain("\n    timeout-minutes: 40\n");
  });
});
