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

function jobBlock(job: string): string {
  return WORKFLOW.split(new RegExp(`^ {2}${job}:`, "m"))[1]?.split(/^ {2}\S/m)[0] ?? "";
}

// The example is what a user would build from the packed tarballs: the packages are built and packed
// first, installed into a copy outside the workspace, and only then built and driven in a browser.
describe("the react-example job", () => {
  const steps = commands("react-example");
  const block = jobBlock("react-example");
  const at = (command: string): number => steps.indexOf(command);
  const EXAMPLE = "node scripts/react-example/example.ts";

  it("exists, and builds the packages before it packs and installs them", () => {
    expect(block).not.toBe("");
    expect(at('pnpm --filter "./packages/*" build')).toBeGreaterThanOrEqual(0);
    expect(at('pnpm --filter "./packages/*" build')).toBeLessThan(at(`${EXAMPLE} install`));
  });

  it("installs, audits, type-checks and builds the example, then runs the smoke test, in that order", () => {
    const order = [
      `${EXAMPLE} install`,
      `${EXAMPLE} audit`,
      `${EXAMPLE} typecheck`,
      `${EXAMPLE} build`,
      "pnpm exec playwright test -c scripts/react-example/playwright.config.ts",
    ].map(at);
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("installs the browser it drives, with the system packages it needs", () => {
    expect(steps).toContain("pnpm exec playwright install --with-deps chromium");
    expect(at("pnpm exec playwright install --with-deps chromium")).toBeLessThan(
      at("pnpm exec playwright test -c scripts/react-example/playwright.config.ts"),
    );
  });

  it("runs against React 18 and React 19, each of its own", () => {
    expect(block).toMatch(/matrix:\n\s+react: \["18", "19"\]/);
    expect(block).toContain("REACT_MAJOR: ${{ matrix.react }}");
  });

  it("is held to what the other jobs are: actions pinned by full commit, no stored credentials, no secrets", () => {
    const uses = [...block.matchAll(/^\s+- uses: (\S+)/gm)].map((match) => match[1] ?? "");
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
    const checkouts = block.match(
      /uses: actions\/checkout@\S+ # \S+\n\s+with:\n\s+persist-credentials: false/g,
    );
    expect(checkouts).toHaveLength(1);
    expect(block).not.toMatch(/secrets\./);
    expect(block).not.toMatch(/permissions:/);
  });

  it("has only read permission for the whole workflow, and publishes nothing anywhere", () => {
    expect(WORKFLOW).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(WORKFLOW).not.toMatch(/\b(npm|pnpm|yarn) publish\b/);
    expect(WORKFLOW).not.toMatch(/contents: write|id-token|packages: write/);
  });
});
