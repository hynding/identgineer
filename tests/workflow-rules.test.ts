import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACTION_PINS,
  actionViolations,
  JOB_WRITE_GRANTS,
  SECRETS_ALLOWED,
  workflowViolations,
} from "./workflow-rules.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHECKOUT = `actions/checkout@${ACTION_PINS["actions/checkout"]?.commit ?? ""} # ${ACTION_PINS["actions/checkout"]?.tag ?? ""}`;
const SETUP_NODE = `actions/setup-node@${ACTION_PINS["actions/setup-node"]?.commit ?? ""} # ${ACTION_PINS["actions/setup-node"]?.tag ?? ""}`;

// A workflow that keeps every rule. Each case below breaks one, as a new workflow might.
const GOOD = `name: Good

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    strategy:
      matrix:
        part: [a, b]
    steps:
      - uses: ${CHECKOUT}
        with:
          persist-credentials: false
      - uses: ${SETUP_NODE}
        with:
          node-version-file: .nvmrc
      - run: node scripts/check.ts --part \${{ matrix.part }}
      - run: |
          echo "$TITLE"
        env:
          TITLE: \${{ github.event.pull_request.title }}

  called:
    uses: ./.github/workflows/release-pack.yml
    permissions:
      contents: read
`;

const rulesBroken = (file: string, text: string): string[] =>
  [...new Set(workflowViolations(file, text).map((violation) => violation.rule))].sort();

function replaced(text: string, from: string, to: string): string {
  expect(text.split(from), `the fixture holds ${JSON.stringify(from)} once`).toHaveLength(2);
  return text.replace(from, to);
}

describe("the workflow rules, on a workflow written to break one", () => {
  it("find nothing wrong with a workflow that keeps them all", () => {
    expect(workflowViolations("good.yml", GOOD)).toEqual([]);
  });

  it.each(
    (
      [
        ["has no top-level permissions", "permissions:\n  contents: read\n\n", "", "permissions"],
        [
          "grants write access to the whole workflow",
          "permissions:\n  contents: read\n",
          "permissions:\n  contents: write\n",
          "permissions",
        ],
        [
          "grants every permission to the whole workflow",
          "permissions:\n  contents: read\n",
          "permissions: write-all\n",
          "permissions",
        ],
        [
          "grants a job a write permission no reviewed job has",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    permissions:\n      contents: write\n",
          "job-permissions",
        ],
        [
          "grants a job every permission",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    permissions: write-all\n",
          "job-permissions",
        ],
        ["uses an action by tag", CHECKOUT, "actions/checkout@v7 # v7", "pinned"],
        [
          "pins an action by commit without naming the version",
          CHECKOUT,
          CHECKOUT.split(" # ")[0] ?? "",
          "pinned",
        ],
        [
          "pins an action to a commit that is not the reviewed one",
          CHECKOUT,
          `actions/checkout@${"0".repeat(40)} # v7.0.1`,
          "pinned",
        ],
        [
          "uses an action no one has reviewed",
          CHECKOUT,
          `someone/checkout@${"1".repeat(40)} # v1.0.0`,
          "pinned",
        ],
        ["runs a container image from a registry", CHECKOUT, "docker://alpine:3.20", "pinned"],
        [
          "checks out keeping the token in git's config",
          "          persist-credentials: false\n",
          "          fetch-depth: 0\n",
          "checkout",
        ],
        [
          "is started by pull_request_target",
          "  pull_request:\n",
          "  pull_request_target:\n",
          "trigger",
        ],
        ["is started by workflow_run", "  pull_request:\n", "  workflow_run:\n", "trigger"],
        [
          "interpolates an untrusted value into a script",
          'echo "$TITLE"',
          'echo "${{ github.event.pull_request.title }}"',
          "run-expression",
        ],
        [
          "interpolates the head branch's name into a one-line script",
          "--part ${{ matrix.part }}",
          "--part ${{ github.head_ref }}",
          "run-expression",
        ],
        [
          "interpolates an input into a script",
          "--part ${{ matrix.part }}",
          "--part ${{ inputs.part }}",
          "run-expression",
        ],
        [
          "reads a secret",
          "TITLE: ${{ github.event.pull_request.title }}",
          "TITLE: ${{ secrets.NPM_TOKEN }}",
          "secrets",
        ],
        [
          "reads a secret by index",
          "TITLE: ${{ github.event.pull_request.title }}",
          "TITLE: ${{ secrets['NPM_TOKEN'] }}",
          "secrets",
        ],
        ["has a job with no timeout", "    timeout-minutes: 10\n", "", "timeout"],
        [
          "has a job with a timeout that is not a number of minutes",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: ${{ matrix.part }}\n",
          "timeout",
        ],
        [
          "calls a reusable workflow from another repository",
          "uses: ./.github/workflows/release-pack.yml",
          `uses: someone/workflows/.github/workflows/x.yml@${"2".repeat(40)} # v1.0.0`,
          "reusable",
        ],
        [
          "lets a step continue past a failure",
          "      - run: node scripts/check.ts",
          "      - continue-on-error: true\n        run: node scripts/check.ts",
          "continue-on-error",
        ],
        [
          "indents a job so the rules' reader would not see it",
          "  called:\n",
          "  called: # the reusable one\n",
          "layout",
        ],
        [
          "writes a mapping in flow style",
          "    branches: [main]\n",
          "    branches: [main]\n    tags: { a: b }\n",
          "layout",
        ],
        [
          "indents a key by an odd number of spaces",
          "          node-version-file: .nvmrc\n",
          "           node-version-file: .nvmrc\n",
          "layout",
        ],
        [
          "puts a tab in a line",
          "    runs-on: ubuntu-latest\n",
          "    runs-on: ubuntu-latest\t\n",
          "layout",
        ],
        [
          "puts a top-level comment between the jobs, hiding the rest from the reader",
          "\n  called:\n",
          "\n# more jobs\n  called:\n",
          "layout",
        ],
        ["uses a YAML alias", "    runs-on: ubuntu-latest\n", "    runs-on: *runner\n", "layout"],
      ] as const
    ).map(([what, from, to, rule]) => [what, rule, from, to] as const),
  )("a workflow that %s breaks the rule %s", (_what, rule, from, to) => {
    expect(rulesBroken("new.yml", replaced(GOOD, from, to))).toEqual([rule]);
  });

  it("keeps a job's reviewed write permission to that job and that workflow", () => {
    const publish = replaced(
      GOOD,
      "    timeout-minutes: 10\n",
      "    timeout-minutes: 10\n    permissions:\n      contents: read\n      id-token: write\n",
    );
    expect(rulesBroken("new.yml", publish)).toEqual(["job-permissions"]);
    expect(JOB_WRITE_GRANTS["release.yml"]?.publish).toEqual({ "id-token": "write" });
  });

  it("allows no secret anywhere today", () => {
    expect(SECRETS_ALLOWED).toEqual({});
  });

  it("names the file and the job in what it reports", () => {
    const [violation] = workflowViolations(
      "new.yml",
      replaced(GOOD, "    timeout-minutes: 10\n", ""),
    );
    expect(violation?.message).toContain("new.yml");
    expect(violation?.message).toContain("check");
  });
});

const GOOD_ACTION = `name: Good action
description: Keeps every rule.

inputs:
  package:
    description: A value.
    required: false
    default: ""

runs:
  using: composite
  steps:
    - uses: ${SETUP_NODE}
      with:
        node-version-file: .nvmrc
    - shell: bash
      env:
        PACKAGE: \${{ inputs.package }}
      run: |
        echo "$PACKAGE"
`;

describe("the rules for a local action", () => {
  it("find nothing wrong with an action that keeps them", () => {
    expect(actionViolations("action.yml", GOOD_ACTION)).toEqual([]);
  });

  it.each(
    (
      [
        ["uses an action by tag", SETUP_NODE, "actions/setup-node@v7 # v7", "pinned"],
        [
          "interpolates any expression into a script, even an input",
          'echo "$PACKAGE"',
          'echo "${{ inputs.package }}"',
          "run-expression",
        ],
        [
          "reads a secret",
          "PACKAGE: ${{ inputs.package }}",
          "PACKAGE: ${{ secrets.TOKEN }}",
          "secrets",
        ],
        [
          "checks out keeping the token",
          `    - uses: ${SETUP_NODE}\n      with:\n        node-version-file: .nvmrc\n`,
          `    - uses: ${CHECKOUT}\n`,
          "checkout",
        ],
        [
          "lets a step continue past a failure",
          "    - shell: bash\n",
          "    - shell: bash\n      continue-on-error: true\n",
          "continue-on-error",
        ],
      ] as const
    ).map(([what, from, to, rule]) => [what, rule, from, to] as const),
  )("an action that %s breaks the rule %s", (_what, rule, from, to) => {
    const broken = replaced(GOOD_ACTION, from, to);
    expect([...new Set(actionViolations("action.yml", broken).map((v) => v.rule))]).toEqual([rule]);
  });
});

function filesUnder(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

const WORKFLOW_FILES = filesUnder(join(ROOT, ".github/workflows")).map((path) =>
  relative(ROOT, path),
);
const ACTION_FILES = filesUnder(join(ROOT, ".github/actions")).map((path) => relative(ROOT, path));

// Every file is found by listing the folders, so a workflow or action added later is held too.
describe("every workflow and local action of the repository", () => {
  it("finds the workflows and the local action", () => {
    expect(WORKFLOW_FILES).toEqual(
      expect.arrayContaining([
        ".github/workflows/ci.yml",
        ".github/workflows/codeql.yml",
        ".github/workflows/release.yml",
        ".github/workflows/release-pack.yml",
      ]),
    );
    expect(ACTION_FILES).toContain(".github/actions/install-browser/action.yml");
  });

  it("holds only YAML files GitHub reads: workflows as .yml, actions as action.yml", () => {
    for (const file of WORKFLOW_FILES) expect(file).toMatch(/^\.github\/workflows\/[\w-]+\.yml$/);
    for (const file of ACTION_FILES)
      expect(file).toMatch(/^\.github\/actions\/[\w-]+\/action\.yml$/);
  });

  it.each(WORKFLOW_FILES)("%s keeps every workflow rule", (file) => {
    expect(workflowViolations(file, readFileSync(join(ROOT, file), "utf8"))).toEqual([]);
  });

  it.each(ACTION_FILES)("%s keeps every action rule", (file) => {
    expect(actionViolations(file, readFileSync(join(ROOT, file), "utf8"))).toEqual([]);
  });

  it("grants a write permission only to the reviewed jobs, each in a workflow that exists", () => {
    for (const [workflow, jobs] of Object.entries(JOB_WRITE_GRANTS)) {
      expect(WORKFLOW_FILES, workflow).toContain(`.github/workflows/${workflow}`);
      expect(Object.keys(jobs).length, workflow).toBeGreaterThan(0);
    }
  });

  it("pins no action that no workflow uses, so the reviewed list is the list in use", () => {
    const text = [...WORKFLOW_FILES, ...ACTION_FILES]
      .map((file) => readFileSync(join(ROOT, file), "utf8"))
      .join("\n");
    for (const [action, { commit }] of Object.entries(ACTION_PINS)) {
      expect(text, action).toContain(`${action}@${commit}`);
    }
  });
});
