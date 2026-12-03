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
    expect(job).toContain(
      "run: pnpm --filter @identgineer/site exec playwright install --with-deps chromium",
    );
    expect(job).toContain('run: pnpm --filter "@identgineer/site..." build');
  });

  it("keeps the reports as workflow artifacts, also when a budget is broken", () => {
    const job = lighthouseJob();
    expect(job).toContain("- if: always()\n        uses: actions/upload-artifact@");
    expect(job).toContain("path: apps/site/lighthouse-reports");
    expect(job).toContain("name: lighthouse-reports-${{ matrix.shard }}");
  });
});
