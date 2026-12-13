import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const WORKFLOW = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

function commands(job: string): string[] {
  const body = WORKFLOW.split(new RegExp(`^ {2}${job}:`, "m"))[1]?.split(/^ {2}\S/m)[0] ?? "";
  return [...body.matchAll(/^\s+- run: (.+)$/gm)].map((match) => match[1] ?? "");
}

// Some checks read build output (dist is git-ignored), so in CI they can only see it if the build
// came first; otherwise they skip and the guarantee they give is empty.
describe("the verify job", () => {
  const steps = commands("verify");

  it("builds before it runs the tests", () => {
    expect(steps).toContain("pnpm build");
    expect(steps.indexOf("pnpm build")).toBeLessThan(steps.indexOf("pnpm test"));
  });
});

// The gate packs what is built, so with no build it would find every dist missing, or, worse, stale.
describe("the tarballs job", () => {
  const steps = commands("tarballs");

  it("builds the packages before it runs the gate", () => {
    expect(steps).toContain('pnpm --filter "./packages/*" build');
    expect(steps).toContain("pnpm tarball-gate");
    expect(steps.indexOf('pnpm --filter "./packages/*" build')).toBeLessThan(
      steps.indexOf("pnpm tarball-gate"),
    );
  });

  it("runs on its own, so the other jobs are not slowed by it and it fails alone", () => {
    expect(WORKFLOW).toMatch(/^ {2}tarballs:\n(?: {4}.*\n| *\n)* {4}runs-on: ubuntu-latest/m);
    expect(commands("verify")).not.toContain("pnpm tarball-gate");
  });
});
