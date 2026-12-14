import { existsSync, readFileSync } from "node:fs";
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
    const install = block.indexOf("uses: ./.github/actions/install-browser");
    expect(install).toBeGreaterThanOrEqual(0);
    expect(block.slice(install, install + 120)).not.toContain("with-deps");
    expect(install).toBeLessThan(
      block.indexOf("pnpm exec playwright test -c scripts/react-example/playwright.config.ts"),
    );
  });

  it("runs against React 18 and React 19, each of its own", () => {
    expect(block).toMatch(/matrix:\n\s+react: \["18", "19"\]/);
    expect(block).toContain("REACT_MAJOR: ${{ matrix.react }}");
  });

  it("is held to what the other jobs are: actions pinned by full commit, no stored credentials, no secrets", () => {
    const uses = [...block.matchAll(/^\s+- uses: (\S+)/gm)].map((match) => match[1] ?? "");
    expect(uses.length).toBeGreaterThan(0);
    // The local action is in this repository, and its own steps are held to the same rule below.
    for (const action of uses.filter((name) => !name.startsWith("./"))) {
      expect(action).toMatch(/@[0-9a-f]{40}$/);
    }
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

// The runner image carries package sources the browser install does not need, and when one of them
// answers 403 the `apt-get update` inside `playwright install --with-deps` fails before any test runs.
// One local action disables them first, so no job can install a browser the other way.
describe("the browser install", () => {
  const ACTION_PATH = new URL("../.github/actions/install-browser/action.yml", import.meta.url);
  const ACTION = existsSync(ACTION_PATH) ? readFileSync(ACTION_PATH, "utf8") : "";
  const USES_ACTION = "uses: ./.github/actions/install-browser";

  function jobNames(): string[] {
    return [...WORKFLOW.matchAll(/^ {2}([a-z][a-z-]*):\s*$/gm)]
      .map((match) => match[1] ?? "")
      .filter((name) => jobBlock(name).includes("runs-on:"));
  }

  function actionSteps(): string[] {
    return ACTION.split(/^ {4}- /m).slice(1);
  }

  it("is a local composite action", () => {
    expect(ACTION).toMatch(/^runs:\n {2}using: composite$/m);
  });

  it("is the only way the workflow installs a browser: no job calls playwright install itself", () => {
    expect(WORKFLOW).not.toMatch(/playwright install(?!-deps)/);
  });

  it("is used by every job that runs a browser, after the checkout that provides the action", () => {
    const browserJobs = jobNames().filter((name) =>
      /^\s+(?:- )?run: .*(?:playwright test|test:browser(?!:parts)|lighthouse)/m.test(
        jobBlock(name),
      ),
    );
    expect(browserJobs.length).toBeGreaterThanOrEqual(4);
    for (const name of browserJobs) {
      const block = jobBlock(name);
      expect(block, name).toContain(USES_ACTION);
      expect(block.indexOf("uses: actions/checkout@"), name).toBeGreaterThanOrEqual(0);
      expect(block.indexOf("uses: actions/checkout@"), name).toBeLessThan(
        block.indexOf(USES_ACTION),
      );
    }
  });

  it("installs system packages only after the unneeded sources are gone, in every job", () => {
    for (const name of jobNames()) {
      const block = jobBlock(name);
      const fallback = block.indexOf("playwright install-deps");
      if (fallback >= 0) expect(block.indexOf(USES_ACTION), name).toBeLessThan(fallback);
    }
  });

  it("removes the Microsoft package source, whatever its file is called, before it installs", () => {
    const steps = actionSteps();
    const removal = steps.findIndex((step) => step.includes("packages.microsoft.com"));
    const install = steps.findIndex((step) => step.includes("playwright"));
    expect(removal).toBeGreaterThanOrEqual(0);
    expect(install).toBeGreaterThanOrEqual(0);
    expect(removal).toBeLessThan(install);
    const script = steps[removal] ?? "";
    expect(script).toContain("/etc/apt/sources.list.d");
    expect(script).toMatch(/\*\.list/);
    expect(script).toMatch(/\*\.sources/);
    expect(script).toMatch(/sudo rm -f -- /);
  });

  it("keeps the install itself strict: nothing hides a failure, and the system packages stay on", () => {
    const install = actionSteps().find((step) => step.includes("playwright")) ?? "";
    expect(install).not.toMatch(/\|\| true|continue-on-error|retry|sudo/);
    expect(ACTION).not.toMatch(/continue-on-error/);
    expect(ACTION).toMatch(/with-deps:\n(?:\s+(?:description|required):.*\n)+\s+default: "true"/);
    expect(install).toContain("--with-deps");
  });

  it("uses no third-party action that is not pinned by full commit", () => {
    const uses = [...ACTION.matchAll(/^\s+(?:- )?uses: (\S+)/gm)].map((match) => match[1] ?? "");
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
    expect(ACTION).not.toMatch(/secrets\./);
  });
});
