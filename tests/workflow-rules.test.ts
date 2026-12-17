import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACTION_PINS,
  actionViolations,
  JOB_WRITE_GRANTS,
  RUNNERS,
  SECRETS_ALLOWED,
  TOKEN_READS,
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
          echo "$HEAD_SHA"
        env:
          HEAD_SHA: \${{ github.event.pull_request.head.sha }}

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
          'echo "$HEAD_SHA"',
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
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ secrets.NPM_TOKEN }}",
          "secrets",
        ],
        [
          "reads a secret by index",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ secrets['NPM_TOKEN'] }}",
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
        ["uses a YAML alias", "    runs-on: ubuntu-latest\n", "    runs-on: *runner\n", "yaml"],
      ] as const
    ).map(([what, from, to, rule]) => [what, rule, from, to] as const),
  )("a workflow that %s breaks the rule %s", (_what, rule, from, to) => {
    expect(rulesBroken("new.yml", replaced(GOOD, from, to))).toEqual([rule]);
  });

  // Each is valid YAML that GitHub reads as the hostile workflow it is; a reader of lines did not.
  const SCRIPT_LINE = "      - run: node scripts/check.ts --part ${{ matrix.part }}\n";
  const HEAD_REF = "${{ github.head_ref }}";
  it.each(
    (
      [
        ["quotes the run key", SCRIPT_LINE, `      - "run": echo ${HEAD_REF}\n`, "run-expression"],
        [
          "spaces the run key from its colon",
          SCRIPT_LINE,
          `      - run : echo ${HEAD_REF}\n`,
          "run-expression",
        ],
        [
          "spaces the run key from its dash",
          SCRIPT_LINE,
          `      -   run: echo ${HEAD_REF}\n`,
          "run-expression",
        ],
        [
          "writes run as an explicit key",
          SCRIPT_LINE,
          `      - ? run\n        : echo ${HEAD_REF}\n`,
          "run-expression",
        ],
        [
          "gives a literal block an indentation indicator",
          SCRIPT_LINE,
          `      - run: |2\n          echo ${HEAD_REF}\n`,
          "run-expression",
        ],
        [
          "gives a folded block an indentation indicator",
          SCRIPT_LINE,
          `      - run: >2-\n          echo ${HEAD_REF}\n`,
          "run-expression",
        ],
        [
          "comments a block header",
          SCRIPT_LINE,
          `      - run: | # why\n          echo ${HEAD_REF}\n`,
          "run-expression",
        ],
        [
          "continues a plain script on the next line",
          SCRIPT_LINE,
          `      - run: echo hi\n          ${HEAD_REF}\n`,
          "run-expression",
        ],
        [
          "continues a double-quoted script on the next line",
          SCRIPT_LINE,
          `      - run: "echo hi\n          ${HEAD_REF}"\n`,
          "run-expression",
        ],
        [
          "puts an expression in the shell",
          SCRIPT_LINE,
          `      - run: echo hi\n        shell: bash -c "${HEAD_REF}" {0}\n`,
          "run-expression",
        ],
        [
          "reads a script through an anchor named by a digit",
          SCRIPT_LINE,
          "      - env:\n          T: &1 ${{ github.event.pull_request.title }}\n        run: *1\n",
          "yaml",
        ],
        [
          "fills the matrix from the event",
          "        part: [a, b]\n",
          "        part: ${{ fromJSON(github.event.pull_request.title) }}\n",
          "run-expression",
        ],
        [
          "passes every secret to a step as JSON",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ toJSON(secrets) }}",
          "secrets",
        ],
        [
          "passes the whole github context, token and all",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ toJSON(github) }}",
          "secrets",
        ],
        [
          "reads the run's token",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ github.token }}",
          "secrets",
        ],
        [
          "reads the run's token by index",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ github['token'] }}",
          "secrets",
        ],
        [
          "reads the run's token by a computed index",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ github.token[matrix.part] }}",
          "secrets",
        ],
        [
          "reads a character of the run's token",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ github.token[0] }}",
          "secrets",
        ],
        [
          "passes the pull request's title through env into GITHUB_ENV",
          '          echo "$HEAD_SHA"\n        env:\n          HEAD_SHA: ${{ github.event.pull_request.head.sha }}\n',
          '          echo "X=$T" >> "$GITHUB_ENV"\n        env:\n          T: ${{ github.event.pull_request.title }}\n',
          "expression",
        ],
        [
          "passes the head branch's name through job env",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    env:\n      BRANCH: ${{ github.head_ref }}\n",
          "expression",
        ],
        [
          "passes its secrets on to a called workflow",
          "    uses: ./.github/workflows/release-pack.yml\n",
          "    uses: ./.github/workflows/release-pack.yml\n    secrets: inherit\n",
          "secrets",
        ],
        [
          "quotes the on key",
          "on:\n  pull_request:\n",
          '"on":\n  pull_request_target:\n',
          "trigger",
        ],
        [
          "names its trigger as a string",
          "on:\n  pull_request:\n  push:\n    branches: [main]\n",
          "on: pull_request_target\n",
          "trigger",
        ],
        [
          "lists its triggers",
          "on:\n  pull_request:\n  push:\n    branches: [main]\n",
          "on: [push, workflow_run]\n",
          "trigger",
        ],
        [
          "quotes a job's permissions key",
          "    timeout-minutes: 10\n",
          '    timeout-minutes: 10\n    "permissions": write-all\n',
          "job-permissions",
        ],
        ["quotes the uses key", SCRIPT_LINE, '      - "uses": evil/x@v1\n', "pinned"],
        ["spaces the uses key from its dash", SCRIPT_LINE, "      -   uses: evil/x@v1\n", "pinned"],
        [
          "uses a local action outside .github/actions",
          SCRIPT_LINE,
          "      - uses: ./scripts/evil\n",
          "pinned",
        ],
        [
          "quotes continue-on-error",
          SCRIPT_LINE,
          '      - "continue-on-error": true\n        run: echo hi\n',
          "continue-on-error",
        ],
        [
          "runs its job in a container",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    container: node:latest\n",
          "image",
        ],
        [
          "runs a service",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    services:\n      db:\n        image: postgres:latest\n",
          "image",
        ],
        [
          "puts persist-credentials in env, where checkout does not read it",
          "        with:\n          persist-credentials: false\n",
          "        env:\n          persist-credentials: false\n",
          "checkout",
        ],
        [
          "runs on a self-hosted runner",
          "    runs-on: ubuntu-latest\n",
          "    runs-on: self-hosted\n",
          "runner",
        ],
        [
          "passes an untrusted value to an action's input",
          "          node-version-file: .nvmrc\n",
          "          node-version-file: ${{ github.event.pull_request.title }}\n",
          "expression",
        ],
        [
          "repeats a key",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    timeout-minutes: 20\n",
          "yaml",
        ],
        [
          "tags a value",
          "    runs-on: ubuntu-latest\n",
          "    runs-on: !!str ubuntu-latest\n",
          "yaml",
        ],
        [
          "adds a second document",
          "    uses: ./.github/workflows/release-pack.yml\n",
          "    uses: ./.github/workflows/release-pack.yml\n---\nname: Second\n",
          "yaml",
        ],
      ] as const
    ).map(([what, from, to, rule]) => [what, rule, from, to] as const),
  )("a workflow that %s breaks the rule %s", (_what, rule, from, to) => {
    expect(rulesBroken("new.yml", replaced(GOOD, from, to))).toContain(rule);
  });

  it.each(
    (
      [
        [
          "anchors a key",
          "    runs-on: ubuntu-latest\n",
          "    &k runs-on: ubuntu-latest\n",
          "yaml",
        ],
        [
          "anchors a value it never reads",
          "    runs-on: ubuntu-latest\n",
          "    runs-on: &runner ubuntu-latest\n",
          "yaml",
        ],
        [
          "merges keys into a job",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    <<:\n      continue-on-error: true\n",
          "yaml",
        ],
        [
          "fills a matrix entry from the event",
          "        part: [a, b]\n",
          "        part: [a, b]\n        include:\n          - part: ${{ github.head_ref }}\n",
          "run-expression",
        ],
        [
          "reads a secret in a condition without ${{ }}",
          "      - run: |\n",
          "      - if: secrets.NPM_TOKEN != ''\n        run: |\n",
          "secrets",
        ],
        [
          "reads the github context by a computed index",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ github[matrix.part] }}",
          "secrets",
        ],
        [
          "reads a secret inside a computed index",
          "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
          "HEAD_SHA: ${{ github.event.pull_request[secrets.NPM_TOKEN] }}",
          "secrets",
        ],
        [
          "hides an expression after }} in a string",
          SCRIPT_LINE,
          `      - run: echo \${{ format('}}', github.head_ref) }}\n`,
          "run-expression",
        ],
        [
          "leaves an expression open",
          SCRIPT_LINE,
          "      - run: echo ${{ github.head_ref\n",
          "run-expression",
        ],
        [
          "lets a job continue past a failure",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    continue-on-error: true\n",
          "continue-on-error",
        ],
        [
          "gives a job a permission level that is not one",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 10\n    permissions:\n      contents: admin\n",
          "job-permissions",
        ],
        [
          "gives a job no time at all",
          "    timeout-minutes: 10\n",
          "    timeout-minutes: 0\n",
          "timeout",
        ],
      ] as const
    ).map(([what, from, to, rule]) => [what, rule, from, to] as const),
  )("a workflow that %s breaks the rule %s", (_what, rule, from, to) => {
    expect(rulesBroken("new.yml", replaced(GOOD, from, to))).toContain(rule);
  });

  // tests/workflow-text.ts reads the workflows line by line for the per-workflow tests; whatever
  // it would misread is refused, so those tests read every workflow as GitHub does.
  it.each([
    ["a quoted key", SCRIPT_LINE, '      - "run": echo hi\n'],
    ["a key spaced from its colon", SCRIPT_LINE, "      - run : echo hi\n"],
    ["an explicit key", SCRIPT_LINE, "      - ? run\n        : echo hi\n"],
    ["an item spaced from its dash", SCRIPT_LINE, "      -   run: echo hi\n"],
    ["an item on the line after its dash", SCRIPT_LINE, "      -\n        run: echo hi\n"],
    ["a block header with an indicator", SCRIPT_LINE, "      - run: |2\n          echo hi\n"],
    ["a block header with a comment", SCRIPT_LINE, "      - run: | # why\n          echo hi\n"],
    ["a plain scalar over two lines", SCRIPT_LINE, "      - run: echo\n          hi\n"],
  ])("refuses %s as layout", (_what, from, to) => {
    expect(rulesBroken("new.yml", replaced(GOOD, from, to))).toEqual(["layout"]);
  });

  it.each([
    [
      "a condition on the event",
      "      - run: |\n",
      "      - if: github.event.pull_request.draft == false\n        run: |\n",
    ],
    [
      "a function and a string in an input",
      "          node-version-file: .nvmrc\n",
      "          node-version-file: ${{ format('{0}.nvmrc', github.ref) }}\n",
    ],
    [
      "a literal index",
      "          node-version-file: .nvmrc\n",
      "          node-version-file: ${{ needs['build'].outputs.file }}\n",
    ],
  ])("reads %s as GitHub does, and finds nothing wrong", (_what, from, to) => {
    expect(workflowViolations("new.yml", replaced(GOOD, from, to))).toEqual([]);
  });

  it("lets only a reviewed job read the run's token, and only into env", () => {
    const token = replaced(
      GOOD,
      "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
      "GH_TOKEN: ${{ github.token }}",
    );
    expect(TOKEN_READS).toEqual({ "release.yml": ["github-release"] });
    expect(rulesBroken("release.yml", token)).toEqual(["secrets"]);
    expect(
      rulesBroken("release.yml", replaced(token, "  check:\n", "  github-release:\n")),
    ).toEqual([]);
    expect(
      rulesBroken(
        "release.yml",
        replaced(
          replaced(token, "${{ github.token }}", "${{ github.token[0] }}"),
          "  check:\n",
          "  github-release:\n",
        ),
      ),
    ).toEqual(["secrets"]);
    const inScript = replaced(token, 'echo "$HEAD_SHA"', 'echo "${{ github.token }}"');
    expect(
      rulesBroken("release.yml", replaced(inScript, "  check:\n", "  github-release:\n")),
    ).toContain("secrets");
  });

  it("runs jobs on GitHub-hosted runners only", () => {
    expect([...RUNNERS]).toEqual(["ubuntu-latest", "ubuntu-24.04", "ubuntu-22.04"]);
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

  it("lets the deploy key alone be read, by deploy.yml's deploy and rollback jobs, into a step's env", () => {
    expect(SECRETS_ALLOWED).toEqual({
      "deploy.yml": { deploy: ["deploy_ssh_key"], rollback: ["deploy_ssh_key"] },
    });
    const key = replaced(
      GOOD,
      "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
      "DEPLOY_SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}",
    );
    const inJob = (text: string, job: string): string =>
      replaced(text, "  check:\n", `  ${job}:\n`);
    expect(rulesBroken("deploy.yml", inJob(key, "deploy"))).toEqual([]);
    expect(rulesBroken("deploy.yml", inJob(key, "rollback"))).toEqual([]);
    expect(rulesBroken("deploy.yml", key)).toEqual(["secrets"]);
    expect(rulesBroken("deploy.yml", inJob(key, "build-site"))).toEqual(["secrets"]);
    expect(rulesBroken("new.yml", inJob(key, "deploy"))).toEqual(["secrets"]);
    const other = replaced(key, "secrets.DEPLOY_SSH_KEY", "secrets.NPM_TOKEN");
    expect(rulesBroken("deploy.yml", inJob(other, "deploy"))).toEqual(["secrets"]);
    const jobEnv = replaced(
      GOOD,
      "    timeout-minutes: 10\n",
      "    timeout-minutes: 10\n    env:\n      DEPLOY_SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}\n",
    );
    expect(rulesBroken("deploy.yml", inJob(jobEnv, "deploy"))).toEqual(["secrets"]);
    const input = replaced(
      GOOD,
      "          node-version-file: .nvmrc\n",
      "          node-version-file: ${{ secrets.DEPLOY_SSH_KEY }}\n",
    );
    expect(rulesBroken("deploy.yml", inJob(input, "deploy"))).toEqual(["secrets"]);
    const script = replaced(GOOD, 'echo "$HEAD_SHA"', 'echo "${{ secrets.DEPLOY_SSH_KEY }}"');
    expect(rulesBroken("deploy.yml", inJob(script, "deploy"))).toContain("secrets");
  });

  it("lets env read the deploy's own variables, and no other", () => {
    const variable = (name: string): string =>
      replaced(
        GOOD,
        "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
        `SETTING: \${{ vars.${name} }}`,
      );
    for (const name of [
      "DEPLOY_HOST",
      "DEPLOY_PORT",
      "DEPLOY_USER",
      "DEPLOY_KNOWN_HOSTS",
      "DEPLOY_BACKEND_URL",
      "STAGING_SITE_URL",
      "PRODUCTION_SITE_URL",
    ]) {
      expect(rulesBroken("new.yml", variable(name)), name).toEqual([]);
    }
    expect(rulesBroken("new.yml", variable("DEPLOY_HOSTS"))).toEqual(["expression"]);
    expect(rulesBroken("new.yml", variable("OTHER"))).toEqual(["expression"]);
    const inScript = replaced(GOOD, 'echo "$HEAD_SHA"', 'echo "${{ vars.DEPLOY_HOST }}"');
    expect(rulesBroken("new.yml", inScript)).toEqual(["run-expression"]);
  });

  // The contract (live) job finds camis' checkout from the workspace's path.
  it("lets env read the run's workspace path, but not a name that only starts like it", () => {
    const workspace = (expression: string): string =>
      replaced(
        GOOD,
        "HEAD_SHA: ${{ github.event.pull_request.head.sha }}",
        `CAMIS_DIR: \${{ ${expression} }}/camis`,
      );
    expect(rulesBroken("new.yml", workspace("github.workspace"))).toEqual([]);
    expect(rulesBroken("new.yml", workspace("github.workspaces"))).toEqual(["expression"]);
    expect(rulesBroken("new.yml", workspace("github.event.workspace"))).toEqual(["expression"]);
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
        [
          "comments a block header to hide an expression",
          '      run: |\n        echo "$PACKAGE"\n',
          '      run: | # why\n        echo "${{ inputs.package }}"\n',
          "run-expression",
        ],
        [
          "uses a local action outside .github/actions",
          `    - uses: ${SETUP_NODE}\n      with:\n        node-version-file: .nvmrc\n`,
          "    - uses: ./scripts/evil\n",
          "pinned",
        ],
        [
          "runs an image of its own",
          "  using: composite\n",
          "  using: docker\n  image: alpine:3.20\n",
          "action-runs",
        ],
      ] as const
    ).map(([what, from, to, rule]) => [what, rule, from, to] as const),
  )("an action that %s breaks the rule %s", (_what, rule, from, to) => {
    const broken = replaced(GOOD_ACTION, from, to);
    expect([...new Set(actionViolations("action.yml", broken).map((v) => v.rule))]).toContain(rule);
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
