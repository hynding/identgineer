import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  jobBlock,
  jobKey,
  jobNames,
  jobPermissions,
  stepMap,
  stepRun,
  steps,
  stepUses,
  topLevel,
} from "./workflow-text.ts";

// The jobs that hold the supply chain on every pull request and on main: the secret scan (ci.yml),
// OpenSSF Scorecard (scorecard.yml) and GitHub's dependency review (dependency-review.yml). The rules
// every workflow keeps (tests/workflow-rules.test.ts) hold these too; this says what each one does.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string): string =>
  existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), "utf8") : "";
const CI = read(".github/workflows/ci.yml");
const SCORECARD = read(".github/workflows/scorecard.yml");
const REVIEW = read(".github/workflows/dependency-review.yml");

const uses = (step: string | undefined): string => (stepUses(step ?? "") ?? "").split("@")[0] ?? "";

describe("the secret-scan job of ci.yml", () => {
  const block = jobBlock(CI, "secret-scan");
  const jobSteps = steps(block);

  it("checks out the whole history, keeping no token, and sets up Node without a cache", () => {
    expect(jobSteps.map(uses)).toEqual(["actions/checkout", "actions/setup-node", "", ""]);
    expect(stepMap(jobSteps[0] ?? "", "with")).toEqual({
      "fetch-depth": "0",
      "persist-credentials": "false",
    });
    expect(stepMap(jobSteps[1] ?? "", "with")).toEqual({
      "node-version-file": ".nvmrc",
      "package-manager-cache": "false",
    });
  });

  it("installs nothing: the scan is Node's own modules and this repository's files", () => {
    expect(block).not.toMatch(/pnpm|npm /);
  });

  it("scans every tracked file", () => {
    expect(stepRun(jobSteps[2] ?? "")).toBe("node scripts/secret-scan/run.ts");
  });

  it("on a pull request, scans every line its commits add, from the event's commits passed through env", () => {
    const step = jobSteps[3] ?? "";
    expect(step).toMatch(/^ {2}if: github\.event_name == 'pull_request'$/m);
    expect(stepRun(step)).toBe('node scripts/secret-scan/run.ts --commits "$PR_BASE" "$PR_HEAD"');
    expect(stepMap(step, "env")).toEqual({
      PR_BASE: "${{ github.event.pull_request.base.sha }}",
      PR_HEAD: "${{ github.event.pull_request.head.sha }}",
    });
  });

  it("has no permissions of its own: it reads what the workflow may", () => {
    expect(jobPermissions(block)).toBeUndefined();
    expect(topLevel(CI, "permissions").trim()).toBe("contents: read");
  });
});

describe("the Scorecard workflow (scorecard.yml)", () => {
  it("runs on pushes to main, every week, and when branch protection changes, never on a pull request", () => {
    const on = topLevel(SCORECARD, "on");
    expect(on.match(/^ {2}[\w-]+:/gm)).toEqual([
      "  push:",
      "  schedule:",
      "  branch_protection_rule:",
    ]);
    expect(on).toMatch(/^ {4}branches: \[main\]$/m);
  });

  it("grants nothing for the whole workflow", () => {
    expect(topLevel(SCORECARD, "permissions")).toBe("{}");
  });

  it("has two jobs: the analysis, then the upload to code scanning", () => {
    expect(jobNames(SCORECARD)).toEqual(["analysis", "upload"]);
  });

  describe("the analysis job", () => {
    const block = jobBlock(SCORECARD, "analysis");
    const jobSteps = steps(block);

    it("runs the third-party analysis with read access only, on the default branch", () => {
      expect(jobPermissions(block)).toEqual({ contents: "read" });
      expect(jobKey(block, "if")).toBe("github.event.repository.default_branch == github.ref_name");
    });

    it("writes SARIF and publishes nothing to the Scorecard API, which would need an OIDC token", () => {
      expect(jobSteps.map(uses)).toEqual([
        "actions/checkout",
        "ossf/scorecard-action",
        "actions/upload-artifact",
      ]);
      expect(stepMap(jobSteps[1] ?? "", "with")).toEqual({
        results_file: "results.sarif",
        results_format: "sarif",
        publish_results: "false",
      });
      expect(SCORECARD).not.toContain("id-token");
    });

    it("keeps the results as the run's artifact", () => {
      expect(stepMap(jobSteps[2] ?? "", "with")).toEqual({
        name: "scorecard-sarif",
        path: "results.sarif",
        "if-no-files-found": "error",
        "retention-days": "14",
      });
    });
  });

  describe("the upload job", () => {
    const block = jobBlock(SCORECARD, "upload");
    const jobSteps = steps(block);

    it("runs no third-party code, and is the one job that may write security events", () => {
      expect(jobKey(block, "needs")).toBe("analysis");
      expect(jobPermissions(block)).toEqual({ contents: "read", "security-events": "write" });
      expect(jobSteps.map(uses)).toEqual([
        "actions/checkout",
        "actions/download-artifact",
        "github/codeql-action/upload-sarif",
      ]);
    });

    it("uploads the analysis' SARIF to code scanning under its own category", () => {
      expect(stepMap(jobSteps[1] ?? "", "with")).toEqual({
        name: "scorecard-sarif",
        path: "${{ runner.temp }}/scorecard",
      });
      expect(stepMap(jobSteps[2] ?? "", "with")).toEqual({
        sarif_file: "${{ runner.temp }}/scorecard/results.sarif",
        category: "scorecard",
      });
    });
  });
});

describe("the dependency review workflow (dependency-review.yml)", () => {
  const block = jobBlock(REVIEW, "review");
  const jobSteps = steps(block);
  const settings = stepMap(jobSteps[0] ?? "", "with");

  it("runs on every pull request, with read access only", () => {
    expect(topLevel(REVIEW, "on").match(/^ {2}[\w-]+:/gm)).toEqual(["  pull_request:"]);
    expect(topLevel(REVIEW, "permissions").trim()).toBe("contents: read");
    expect(jobPermissions(block)).toBeUndefined();
  });

  it("is GitHub's dependency review, and nothing else", () => {
    expect(jobSteps.map(uses)).toEqual(["actions/dependency-review-action"]);
  });

  it("fails on an advisory as severe as the audit's, in every dependency scope, and comments on nothing", () => {
    expect(settings["fail-on-severity"]).toBe("high");
    expect(settings["fail-on-scopes"]).toBe("runtime, development, unknown");
    expect(settings).not.toHaveProperty("comment-summary-in-pr");
    expect(settings).not.toHaveProperty("warn-only");
  });

  it("allows only the licences the lockfile's packages have today, and excepts one package by name", () => {
    expect(settings["allow-licenses"]?.split(/,\s*/)).toEqual([
      "0BSD",
      "Apache-2.0",
      "BlueOak-1.0.0",
      "BSD-2-Clause",
      "BSD-3-Clause",
      "CC-BY-4.0",
      "CC0-1.0",
      "ISC",
      "MIT",
      "MPL-2.0",
    ]);
    expect(settings["allow-dependencies-licenses"]).toBe("pkg:npm/sentry");
    expect(settings).not.toHaveProperty("deny-licenses");
  });
});
