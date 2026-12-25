import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BACKEND_HEALTH_ATTEMPTS, HEALTH } from "../scripts/deploy/settings.ts";
import { ACTION_PINS } from "./workflow-rules.ts";
import {
  allUses,
  evaluateExpression,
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

// The Deploy workflow (docs/DEPLOY.md): started by hand only, a dry run unless asked otherwise, one
// run at a time for each environment, the builds kept away from the environment and its secret,
// and the jobs that hold the key installing nothing.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string): string =>
  existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), "utf8") : "";
const DEPLOY = read(".github/workflows/deploy.yml");
const CI = read(".github/workflows/ci.yml");

const SITE_URL =
  "inputs.environment == 'production' && vars.PRODUCTION_SITE_URL || inputs.environment == 'staging' && vars.STAGING_SITE_URL || ''";
const SETTINGS = {
  DEPLOY_HOST: "${{ vars.DEPLOY_HOST }}",
  DEPLOY_PORT: "${{ vars.DEPLOY_PORT }}",
  DEPLOY_USER: "${{ vars.DEPLOY_USER }}",
  DEPLOY_KNOWN_HOSTS: "${{ vars.DEPLOY_KNOWN_HOSTS }}",
  DEPLOY_SITE_URL: `\${{ ${SITE_URL} }}`,
  DEPLOY_BACKEND_URL: "${{ vars.DEPLOY_BACKEND_URL }}",
  DEPLOY_SSH_KEY: "${{ secrets.DEPLOY_SSH_KEY }}",
};

const stepsOf = (job: string): string[] => steps(jobBlock(DEPLOY, job));
const runStep = (job: string, script: string): string | undefined =>
  stepsOf(job).find((step) => stepRun(step)?.startsWith(script) === true);
const runs = (job: string): string[] =>
  stepsOf(job).flatMap((step) => {
    const run = stepRun(step);
    return run === undefined ? [] : [run];
  });

/** The key a line's `${{ }}` sits under: its own key, or the block (env, with, outputs) it is in. */
function expressionPlaces(workflow: string): string[] {
  const lines = workflow.split("\n");
  const indentOf = (line: string): number => line.length - line.trimStart().length;
  return lines.flatMap((line, index) => {
    if (!line.includes("${{")) return [];
    const own = /^\s*(?:- )?([\w-]+):/.exec(line)?.[1] ?? "";
    const indent = indentOf(line);
    let parent = "";
    for (let at = index - 1; at >= 0; at -= 1) {
      const above = lines[at] ?? "";
      if (above.trim() === "" || indentOf(above) >= indent) continue;
      parent = /^\s*(?:- )?([\w-]+):/.exec(above)?.[1] ?? "";
      break;
    }
    return [`${parent}/${own}`];
  });
}

describe("the deploy workflow (deploy.yml)", () => {
  it("exists", () => {
    expect(DEPLOY).not.toBe("");
  });

  it("runs only when started by hand: no pull request, push, schedule or other workflow starts it", () => {
    expect(topLevel(DEPLOY, "on").match(/^ {2}[\w-]+:/gm)).toEqual(["  workflow_dispatch:"]);
  });

  it("asks where, what and which action, and is a dry run unless the person starting it says otherwise", () => {
    const on = topLevel(DEPLOY, "on");
    const input = (name: string): string =>
      new RegExp(`^ {6}${name}:\\n((?: {8}.*\\n)*)`, "m").exec(on)?.[1] ?? "";
    expect(input("environment")).toMatch(
      /type: choice\n {8}options:\n {10}- staging\n {10}- production\n {8}default: staging\n/,
    );
    expect(input("target")).toMatch(
      /type: choice\n {8}options:\n {10}- site\n {10}- backend\n {10}- both\n {8}default: site\n/,
    );
    expect(input("action")).toMatch(
      /type: choice\n {8}options:\n {10}- deploy\n {10}- rollback\n {8}default: deploy\n/,
    );
    expect(input("release")).toMatch(/type: string\n/);
    expect(input("dry-run")).toMatch(/type: boolean\n {8}default: true\n/);
  });

  it("grants nothing for the whole workflow, and each job only reads the repository", () => {
    expect(topLevel(DEPLOY, "permissions")).toBe("{}");
    for (const job of jobNames(DEPLOY)) {
      expect(jobPermissions(jobBlock(DEPLOY, job)), job).toEqual({ contents: "read" });
    }
  });

  it.each([
    ["staging", "deploy-staging"],
    ["production", "deploy-production"],
  ])(
    "runs one deploy or rollback of %s at a time, the next waiting rather than cancelling it",
    (environment, group) => {
      const concurrency = topLevel(DEPLOY, "concurrency");
      const template = /^ {2}group: deploy-\$\{\{ (.+) \}\}$/m.exec(concurrency)?.[1] ?? "";
      expect(
        `deploy-${String(evaluateExpression(template, { "inputs.environment": environment }))}`,
      ).toBe(group);
      expect(concurrency).toMatch(/^ {2}cancel-in-progress: false$/m);
    },
  );

  it("has the two builds, the deploy and the rollback, each with a time limit", () => {
    expect(jobNames(DEPLOY)).toEqual(["build-site", "build-backend", "deploy", "rollback"]);
    for (const job of jobNames(DEPLOY)) {
      expect(jobKey(jobBlock(DEPLOY, job), "timeout-minutes"), job).toMatch(/^\d+$/);
    }
  });

  it("gives the deploy and the rollback time for both targets' health checks at their longest", () => {
    const longest = (attempts: number): number =>
      (attempts * HEALTH.timeoutMs + (attempts - 1) * HEALTH.delayMs) / 1000;
    // The backend's check, then the site's page and its release-id.txt, with five minutes to spare
    // for the connections, the Artisan steps and the uploads.
    const needed = longest(BACKEND_HEALTH_ATTEMPTS) + 2 * longest(HEALTH.attempts) + 300;
    for (const job of ["deploy", "rollback"]) {
      expect(Number(jobKey(jobBlock(DEPLOY, job), "timeout-minutes")) * 60, job).toBeGreaterThan(
        needed,
      );
    }
  });

  it("pins every action by the full commit of a reviewed version, and uses no other", () => {
    const uses = allUses(DEPLOY);
    expect(uses.length).toBeGreaterThan(0);
    for (const { action, comment } of uses) {
      const [repository, commit] = action.split("@");
      const pin = ACTION_PINS[repository ?? ""];
      expect(pin, `${action} is not one of the reviewed actions`).toBeDefined();
      expect(commit, action).toBe(pin?.commit);
      expect(comment, action).toBe(pin?.tag);
    }
  });

  it("checks out without keeping the token, and restores no cache another run saved", () => {
    for (const job of jobNames(DEPLOY)) {
      for (const step of stepsOf(job)) {
        const uses = stepUses(step) ?? "";
        if (uses.startsWith("actions/checkout@")) {
          expect(stepMap(step, "with")["persist-credentials"], job).toBe("false");
        }
        if (uses.startsWith("actions/setup-node@")) {
          expect(stepMap(step, "with")["package-manager-cache"], job).toBe("false");
        }
      }
    }
    expect(DEPLOY).not.toMatch(/actions\/cache|^\s+cache:/m);
  });

  it("interpolates no expression into a script, and writes expressions only where GitHub reads them as values", () => {
    for (const job of jobNames(DEPLOY)) {
      for (const run of runs(job)) expect(run, job).not.toContain("${{");
    }
    for (const place of expressionPlaces(DEPLOY)) {
      expect(place).toMatch(
        /^(?:env\/[\w-]+|with\/[\w-]+|outputs\/[\w-]+|[\w-]+\/if|concurrency\/group|[\w-]+\/environment)$/,
      );
    }
  });

  it("lets no step continue past a failure, and asks for no OIDC token", () => {
    expect(DEPLOY).not.toMatch(/continue-on-error|id-token|pull_request_target/);
  });

  describe("the builds", () => {
    it("build only what a deploy needs: the site unless only the backend is deployed, and the other way round", () => {
      expect(jobKey(jobBlock(DEPLOY, "build-site"), "if")).toBe(
        "${{ inputs.action == 'deploy' && inputs.target != 'backend' }}",
      );
      expect(jobKey(jobBlock(DEPLOY, "build-backend"), "if")).toBe(
        "${{ inputs.action == 'deploy' && inputs.target != 'site' }}",
      );
    });

    it("run in no environment and read no secret: the packages they install never see the key", () => {
      for (const job of ["build-site", "build-backend"]) {
        const block = jobBlock(DEPLOY, job);
        expect(jobKey(block, "environment"), job).toBe("");
        expect(block, job).not.toContain("secrets.");
      }
    });

    it.each([
      [
        "production",
        "https://www.example.org/",
        "https://staging.example.org/",
        "https://www.example.org/",
      ],
      [
        "staging",
        "https://www.example.org/",
        "https://staging.example.org/",
        "https://staging.example.org/",
      ],
      // An environment whose address is not set gets none, never the other environment's.
      ["production", "", "https://staging.example.org/", ""],
      ["staging", "https://www.example.org/", "", ""],
    ])(
      "build the site for %s with its own address (production %j, staging %j)",
      (environment, production, staging, expected) => {
        const build = runStep("build-site", 'pnpm --filter "@identgineer/site..." build') ?? "";
        const value = stepMap(build, "env").IDG_SITE_URL ?? "";
        expect(value).toBe(`\${{ ${SITE_URL} }}`);
        expect(
          evaluateExpression(SITE_URL.replace(" || ''", ""), {
            "inputs.environment": environment,
            "vars.PRODUCTION_SITE_URL": production,
            "vars.STAGING_SITE_URL": staging,
          }) || "",
        ).toBe(expected);
      },
    );

    it("hand the deploy job the digest of what they built, outside the artifact it vouches for", () => {
      for (const [job, folder] of [
        ["build-site", "apps/site/www"],
        ["build-backend", '"$RUNNER_TEMP/release/backend"'],
      ] as const) {
        const block = jobBlock(DEPLOY, job);
        expect(jobKey(block, "outputs")).toContain("digest: ${{ steps.digest.outputs.digest }}");
        expect(runs(job)).toContain(
          `digest=$(node scripts/deploy/run.ts digest ${folder})\necho "digest=$digest" >> "$GITHUB_OUTPUT"\n`,
        );
      }
    });

    it("upload every file of the release, hidden ones (.htaccess) included, kept one day", () => {
      for (const [job, name] of [
        ["build-site", "site"],
        ["build-backend", "backend"],
      ] as const) {
        const upload = stepsOf(job).find((step) =>
          stepUses(step)?.startsWith("actions/upload-artifact@"),
        );
        expect(stepMap(upload ?? "", "with"), job).toMatchObject({
          name,
          "include-hidden-files": "true",
          "if-no-files-found": "error",
          "retention-days": "1",
        });
      }
    });

    it("build the backend as the live contract does, test it, and pack the tested app", () => {
      const block = jobBlock(DEPLOY, "build-backend");
      expect(block).toMatch(
        /uses: actions\/checkout@[0-9a-f]{40} # \S+\n\s+with:\n\s+repository: hynding\/camis\n\s+ref: 15c2d8d9dc1b43ed6faafd3f6f41be0b1b44706b\n\s+path: camis\n\s+persist-credentials: false\n/,
      );
      expect(CI).toContain("ref: 15c2d8d9dc1b43ed6faafd3f6f41be0b1b44706b");
      const pack = runStep("build-backend", "node cms/scripts/live-backend.js -- ");
      expect(stepRun(pack ?? "")).toBe(
        'node cms/scripts/live-backend.js -- node scripts/deploy/run.ts package-backend cms/generated/live/strapi-php "$RUNNER_TEMP/release/backend"',
      );
      expect(stepMap(pack ?? "", "env")).toEqual({ CAMIS_DIR: "${{ github.workspace }}/camis" });
    });
  });

  describe.each(["deploy", "rollback"])("the %s job", (job) => {
    const block = jobBlock(DEPLOY, job);
    const script =
      job === "deploy"
        ? 'node scripts/deploy/run.ts deploy "$TARGET" "$RUNNER_TEMP/release"'
        : 'node scripts/deploy/run.ts rollback "$TARGET" "$RELEASE"';

    it("runs in the environment chosen, whose reviewers approve it", () => {
      expect(jobKey(block, "environment")).toBe("${{ inputs.environment }}");
    });

    it("installs nothing: it checks out, sets up Node, and downloads what was built", () => {
      const uses = stepsOf(job).flatMap((step) => {
        const action = stepUses(step);
        return action === undefined ? [] : [action.split("@")[0]];
      });
      expect(new Set(uses)).toEqual(
        new Set(
          job === "deploy"
            ? ["actions/checkout", "actions/setup-node", "actions/download-artifact"]
            : ["actions/checkout", "actions/setup-node"],
        ),
      );
      expect(block).not.toMatch(/pnpm|npm (?:install|ci)|composer|pip/);
    });

    it("reads the key in the one step that deploys, with every setting, the inputs and a dry run unless unchecked", () => {
      expect(block.match(/secrets\./g)).toHaveLength(1);
      const step = runStep(job, script);
      expect(step, script).toBeDefined();
      expect(stepMap(step ?? "", "env")).toEqual({
        TARGET: "${{ inputs.target }}",
        ...(job === "rollback" ? { RELEASE: "${{ inputs.release }}" } : {}),
        DRY_RUN: "${{ inputs.dry-run }}",
        DEPLOY_ENVIRONMENT: "${{ inputs.environment }}",
        ...(job === "deploy"
          ? {
              EXPECTED_SITE_DIGEST: "${{ needs.build-site.outputs.digest }}",
              EXPECTED_BACKEND_DIGEST: "${{ needs.build-backend.outputs.digest }}",
            }
          : {}),
        ...SETTINGS,
      });
    });

    it("removes the key's folder after the deploy step whatever happened", () => {
      const all = stepsOf(job);
      const deploy = all.findIndex((step) => stepRun(step)?.startsWith(script) === true);
      const cleanup = all.findIndex(
        (step) => stepRun(step) === 'rm -rf -- "$RUNNER_TEMP/deploy-ssh"',
      );
      expect(cleanup).toBeGreaterThan(deploy);
      expect(all[cleanup]).toMatch(/^ {2}if: always\(\)$/m);
    });
  });

  it("deploys only after the builds it needs have passed, and rolls back with no build", () => {
    const deploy = jobBlock(DEPLOY, "deploy");
    expect(jobKey(deploy, "needs")).toBe("[build-site, build-backend]");
    expect(jobKey(deploy, "if")).toBe(
      "${{ !cancelled() && inputs.action == 'deploy' && !contains(needs.*.result, 'failure') }}",
    );
    const rollback = jobBlock(DEPLOY, "rollback");
    expect(jobKey(rollback, "needs")).toBe("");
    expect(jobKey(rollback, "if")).toBe("${{ inputs.action == 'rollback' }}");
  });

  it("downloads each release the deploy needs into the folder the script reads", () => {
    const downloads = stepsOf("deploy").filter((step) =>
      stepUses(step)?.startsWith("actions/download-artifact@"),
    );
    expect(
      downloads.map((step) => [/^ {2}if: (.*)$/m.exec(step)?.[1], stepMap(step, "with")]),
    ).toEqual([
      [
        "${{ inputs.target != 'backend' }}",
        { name: "site", path: "${{ runner.temp }}/release/site" },
      ],
      [
        "${{ inputs.target != 'site' }}",
        { name: "backend", path: "${{ runner.temp }}/release/backend" },
      ],
    ]);
  });
});

// The jobs that hold the key install nothing, so the script they run may import only Node's own
// modules and other files of this repository: no third-party code runs where the key is.
describe("the deploy script the deploy and rollback jobs run", () => {
  it("imports nothing but Node's modules and this repository's files", () => {
    const seen = new Set<string>();
    const visit = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(
        /^(?:import|export) (?:(?:type )?[^"]*from )?"([^"]+)";$|\bimport\(\s*"([^"]+)"/gm,
      )) {
        const specifier = match[1] ?? match[2] ?? "";
        if (specifier.startsWith("node:")) continue;
        expect(specifier, `${file} imports ${specifier}`).toMatch(/^\.\.?\//);
        visit(fileURLToPath(new URL(specifier, `file://${file}`)));
      }
    };
    visit(join(ROOT, "scripts/deploy/run.ts"));
    expect(seen.size).toBeGreaterThan(8);
  });
});

describe("ci.yml and the deploy", () => {
  it("never calls the deploy workflow, and reads no secret", () => {
    expect(CI).not.toContain("deploy.yml");
    expect(CI).not.toContain("secrets.");
  });

  // The preview of a pull request: the site the site-apache job already builds and serves under
  // Apache, downloadable from the run, so no job is added and nothing is published anywhere.
  it("keeps the site the site-apache job built as the run's preview artifact, for three days", () => {
    const block = jobBlock(CI, "site-apache");
    const all = steps(block);
    const build = all.findIndex(
      (step) => stepRun(step) === 'pnpm --filter "@identgineer/site..." build',
    );
    const upload = all.findIndex(
      (step) => stepUses(step)?.startsWith("actions/upload-artifact@") === true,
    );
    expect(build).toBeGreaterThanOrEqual(0);
    expect(upload).toBeGreaterThan(build);
    expect(stepMap(all[upload] ?? "", "with")).toEqual({
      name: "site-preview",
      path: "apps/site/www",
      "include-hidden-files": "true",
      "if-no-files-found": "error",
      "retention-days": "3",
    });
    const pin = ACTION_PINS["actions/upload-artifact"];
    expect(stepUses(all[upload] ?? "")).toBe(`actions/upload-artifact@${pin?.commit ?? ""}`);
  });
});
