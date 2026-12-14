import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { CHECKSUM_FILE, digestOf, writeChecksums } from "../scripts/release/checksums.ts";
import {
  fixtureManifest,
  stubNpm,
  writeFixtureTarball,
} from "../scripts/release/fixture-tarball.ts";
import { RELEASE_SETTINGS } from "../scripts/release/settings.ts";
import { SHIPPED_PACKAGE_DIRECTORIES } from "../scripts/tarball-gate/packages.ts";
import {
  allUses,
  evaluateExpression,
  jobBlock,
  jobKey,
  jobNames,
  jobPermissions,
  stepId,
  stepMap,
  stepRun,
  steps,
  stepUses,
  topLevel,
} from "./workflow-text.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORKFLOWS = join(ROOT, ".github/workflows");
const read = (name: string): string =>
  existsSync(join(WORKFLOWS, name)) ? readFileSync(join(WORKFLOWS, name), "utf8") : "";
const RELEASE = read("release.yml");
const PACK = read("release-pack.yml");
const CI = read("ci.yml");
const RELEASE_WORKFLOWS = { "release.yml": RELEASE, "release-pack.yml": PACK };
const PACK_WORKFLOW = "./.github/workflows/release-pack.yml";
const TIMEOUT = 30_000;

// Every action the release uses, pinned by the full commit its version tag names. Each commit was
// checked against the action's repository (`git ls-remote https://github.com/<action> refs/tags/<tag>`);
// docs/PUBLISHING.md says how to move one.
const PINS: Record<string, { commit: string; tag: string }> = {
  "actions/checkout": { commit: "3d3c42e5aac5ba805825da76410c181273ba90b1", tag: "v7.0.1" },
  "pnpm/action-setup": { commit: "73e46992e05b19abd31f2f3c20e0e7370d762115", tag: "v6.1.1" },
  "actions/setup-node": { commit: "949feb2413d6458794dcd2491c4babbbce0c15c1", tag: "v7.1.0" },
  "actions/upload-artifact": { commit: "043fb46d1a93c77aae656e7c1c64a875d1fc6a0a", tag: "v7.0.1" },
  "actions/download-artifact": {
    commit: "9000827ccba6bdab643e8b6fd33ac0654aef8333",
    tag: "v8.0.2",
  },
};
// The Node the jobs that run npm publish use: its bundled npm (11.21.3, nodejs.org/dist/index.json)
// is newer than the 11.5.1 trusted publishing needs. Node 22's npm (10.9) is too old.
const PUBLISH_NODE = "24.24.0";
// A dependency cache, but not setup-node's input that turns its package-manager cache off.
const CACHE = /actions\/cache|(?<![\w-])cache/;

const runs = (block: string): string[] =>
  steps(block).flatMap((step) => {
    const run = stepRun(step);
    return run === undefined ? [] : [run];
  });

describe("the release workflow (release.yml)", () => {
  it("runs only when started by hand: no pull request, push, schedule or other workflow starts it", () => {
    expect(topLevel(RELEASE, "on").match(/^ {2}[\w-]+:/gm)).toEqual(["  workflow_dispatch:"]);
  });

  it("is a dry run unless the person starting it says otherwise", () => {
    const on = topLevel(RELEASE, "on");
    expect(on).toMatch(
      /^ {6}dry-run:\n(?: {8}.*\n)*? {8}type: boolean\n(?: {8}.*\n)*? {8}default: true\n/m,
    );
  });

  it("grants nothing for the whole workflow, so each job states what it needs", () => {
    expect(topLevel(RELEASE, "permissions")).toBe("{}");
  });

  // A run waiting in a group is replaced by a newer one in the same group.
  it.each([
    { dryRun: true, ref: "refs/heads/main", group: "release-dry-run" },
    { dryRun: true, ref: "refs/heads/feature", group: "release-dry-run" },
    { dryRun: false, ref: "refs/heads/main", group: "release-publish" },
    { dryRun: false, ref: "refs/heads/feature", group: "release-refs/heads/feature" },
  ])(
    "queues a run (dry run $dryRun, from $ref) in $group, so only a real release from main can replace a real release from main waiting to start",
    ({ dryRun, ref, group }) => {
      const concurrency = topLevel(RELEASE, "concurrency");
      const template = /^ {2}group: release-\$\{\{ (.+) \}\}$/m.exec(concurrency)?.[1];
      expect(template, concurrency).toBeDefined();
      const value = evaluateExpression(template ?? "", {
        "inputs.dry-run": dryRun,
        "github.ref": ref,
      });
      expect(`release-${String(value)}`).toBe(group);
      expect(concurrency).toMatch(/^ {2}cancel-in-progress: false$/m);
    },
  );

  it("has three jobs: the pack (with its dry run), the publish, and the GitHub release", () => {
    expect(jobNames(RELEASE)).toEqual(["pack", "publish", "github-release"]);
  });

  it("packs through the same workflow the pull requests run, with read access only", () => {
    const pack = jobBlock(RELEASE, "pack");
    expect(jobKey(pack, "uses")).toBe(PACK_WORKFLOW);
    expect(jobPermissions(pack)).toEqual({ contents: "read" });
  });

  describe("the publish job", () => {
    const publish = jobBlock(RELEASE, "publish");
    const publishSteps = steps(publish);

    it("runs only for a real release from main, after the pack and its dry run", () => {
      expect(jobKey(publish, "needs")).toBe("pack");
      expect(jobKey(publish, "if")).toBe(
        "${{ inputs.dry-run == false && github.ref == 'refs/heads/main' }}",
      );
    });

    it("is the only job with an OIDC token, and has nothing else but read access", () => {
      expect(jobPermissions(publish)).toEqual({ contents: "read", "id-token": "write" });
    });

    it("runs in the protected release environment", () => {
      expect(jobKey(publish, "environment")).toBe("release");
    });

    it("installs nothing: it checks out, sets up the Node whose npm can publish, and downloads the packed release", () => {
      expect(publishSteps.map(stepUses)).toEqual([
        expect.stringMatching(/^actions\/checkout@/),
        expect.stringMatching(/^actions\/setup-node@/),
        expect.stringMatching(/^actions\/download-artifact@/),
        undefined,
      ]);
      expect(stepMap(publishSteps[1] ?? "", "with")).toEqual({
        "node-version": PUBLISH_NODE,
        "package-manager-cache": "false",
      });
      expect(publish).not.toMatch(/pnpm|npm (ci|install)/);
      expect(publish).not.toMatch(CACHE);
    });

    it("publishes the packed tarballs through the release script, with the input's dry-run setting and the pack job's digest", () => {
      const last = publishSteps.at(-1) ?? "";
      expect(stepRun(last)).toBe('node scripts/release/run.ts publish "$RUNNER_TEMP/release"');
      expect(stepMap(last, "env")).toEqual({
        DRY_RUN: "${{ inputs.dry-run }}",
        EXPECTED_SUMS: "${{ needs.pack.outputs.sums }}",
      });
      expect(stepMap(publishSteps[2] ?? "", "with")).toEqual({
        name: "release",
        path: "${{ runner.temp }}/release",
      });
    });
  });

  describe("the GitHub release job", () => {
    const release = jobBlock(RELEASE, "github-release");

    it("runs only after the publish, may write the repository's releases, and has no OIDC token", () => {
      expect(jobKey(release, "needs")).toBe("[pack, publish]");
      expect(jobPermissions(release)).toEqual({ contents: "write" });
    });

    // It needs the publish, which runs only once the environment's reviewers approve; a second
    // environment here would ask them again for a step that publishes nothing to npm.
    it("is not in the release environment: only the publish asks for approval", () => {
      expect(jobKey(release, "environment")).toBe("");
    });

    it("creates the release through the release script, with the run's own token", () => {
      const last = steps(release).at(-1) ?? "";
      expect(stepRun(last)).toBe(
        'node scripts/release/run.ts github-release "$RUNNER_TEMP/release"',
      );
      expect(stepMap(last, "env")).toEqual({
        DRY_RUN: "${{ inputs.dry-run }}",
        EXPECTED_SUMS: "${{ needs.pack.outputs.sums }}",
        GH_TOKEN: "${{ github.token }}",
      });
    });
  });
});

describe("the pack workflow (release-pack.yml), which pull requests run too", () => {
  it("is only called by other workflows", () => {
    expect(topLevel(PACK, "on").match(/^ {2}[\w-]+:/gm)).toEqual(["  workflow_call:"]);
  });

  it("grants nothing for the whole workflow, and each job only reads", () => {
    expect(topLevel(PACK, "permissions")).toBe("{}");
    expect(jobNames(PACK)).toEqual(["pack", "dry-run"]);
    for (const job of jobNames(PACK)) {
      expect(jobPermissions(jobBlock(PACK, job)), job).toEqual({ contents: "read" });
    }
  });

  it("has no publish, no OIDC token and no environment: a pull request cannot reach a real publish", () => {
    expect(PACK).not.toMatch(/id-token|environment:|DRY_RUN: "?false|inputs\./);
  });

  it("outputs the digest of the checksum file the pack job wrote", () => {
    expect(topLevel(PACK, "on")).toContain("value: ${{ jobs.pack.outputs.sums }}");
    const pack = jobBlock(PACK, "pack");
    expect(jobKey(pack, "outputs")).toContain("sums: ${{ steps.sums.outputs.sha256 }}");
  });

  describe("the pack job", () => {
    const pack = jobBlock(PACK, "pack");
    const commands = runs(pack);
    const at = (command: string): number => commands.indexOf(command);

    it("builds, runs the gate, packs once what the gate checked, records the digest, then uploads, in that order", () => {
      const order = [
        "pnpm install --frozen-lockfile",
        'pnpm --filter "./packages/*" build',
        'pnpm tarball-gate --record "$RUNNER_TEMP/gated.json"',
        'node scripts/release/run.ts pack "$RUNNER_TEMP/release" --gated "$RUNNER_TEMP/gated.json"',
      ].map(at);
      expect(order.every((index) => index >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      const all = steps(pack);
      const sums = all.findIndex((step) => stepId(step) === "sums");
      const upload = all.findIndex((step) =>
        stepUses(step)?.startsWith("actions/upload-artifact@"),
      );
      const packStep = all.findIndex((step) =>
        stepRun(step)?.startsWith("node scripts/release/run.ts pack"),
      );
      expect(packStep).toBeLessThan(sums);
      expect(sums).toBeLessThan(upload);
      expect(upload).toBe(all.length - 1);
    });

    it("uploads the whole release folder (tarballs, SBOMs and checksums) as the run's artifact", () => {
      const upload = steps(pack).at(-1) ?? "";
      expect(stepMap(upload, "with")).toEqual({
        name: "release",
        path: "${{ runner.temp }}/release",
        "if-no-files-found": "error",
        "retention-days": "30",
      });
    });

    it("uses no dependency cache, so nothing another run saved goes into a release", () => {
      expect(pack).not.toMatch(CACHE);
    });
  });

  describe("the dry-run job", () => {
    const dryRun = jobBlock(PACK, "dry-run");
    const dryRunSteps = steps(dryRun);

    it("runs after the pack, with the Node the publish job uses, and installs nothing", () => {
      expect(jobKey(dryRun, "needs")).toBe("pack");
      expect(stepMap(dryRunSteps[1] ?? "", "with")).toEqual({
        "node-version": PUBLISH_NODE,
        "package-manager-cache": "false",
      });
      expect(dryRun).not.toMatch(/pnpm|npm (ci|install)/);
      expect(dryRun).not.toMatch(CACHE);
    });

    it("runs the publish script as the publish job does, with a dry run it cannot turn off", () => {
      const last = dryRunSteps.at(-1) ?? "";
      expect(stepRun(last)).toBe('node scripts/release/run.ts publish "$RUNNER_TEMP/release"');
      expect(stepMap(last, "env")).toEqual({
        DRY_RUN: "true",
        EXPECTED_SUMS: "${{ needs.pack.outputs.sums }}",
      });
    });
  });
});

describe("ci.yml", () => {
  it("runs the release's pack and dry run on every pull request, with read access only", () => {
    const job = jobBlock(CI, "release-dry-run");
    expect(jobKey(job, "uses")).toBe(PACK_WORKFLOW);
    expect(jobPermissions(job)).toEqual({ contents: "read" });
  });

  it("never calls the release workflow itself", () => {
    expect(CI).not.toContain("release.yml");
  });
});

describe.each(Object.entries(RELEASE_WORKFLOWS))("%s, as a whole", (name, workflow) => {
  it("exists", () => {
    expect(workflow).not.toBe("");
  });

  it("pins every action by the full commit of its version, the version named beside it", () => {
    const uses = allUses(workflow).filter(({ action }) => !action.startsWith("./"));
    expect(uses.length).toBeGreaterThan(0);
    for (const { action, comment } of uses) {
      const [repository, commit] = action.split("@");
      const pin = PINS[repository ?? ""];
      expect(pin, `${action} is not one of the reviewed actions`).toBeDefined();
      expect(commit, action).toBe(pin?.commit);
      expect(comment, action).toBe(pin?.tag);
    }
  });

  it("checks out without keeping the token in the repository's git config", () => {
    for (const job of jobNames(workflow)) {
      for (const step of steps(jobBlock(workflow, job))) {
        if (stepUses(step)?.startsWith("actions/checkout@") !== true) continue;
        expect(stepMap(step, "with"), `${name} ${job}`).toEqual({ "persist-credentials": "false" });
      }
    }
  });

  it("turns off setup-node's package-manager cache wherever it sets up Node", () => {
    let setups = 0;
    for (const job of jobNames(workflow)) {
      for (const step of steps(jobBlock(workflow, job))) {
        if (stepUses(step)?.startsWith("actions/setup-node@") !== true) continue;
        setups += 1;
        expect(stepMap(step, "with")["package-manager-cache"], `${name} ${job}`).toBe("false");
      }
    }
    expect(setups).toBeGreaterThan(0);
  });

  it("interpolates no expression into a script: values reach a step through env", () => {
    for (const job of jobNames(workflow)) {
      for (const step of steps(jobBlock(workflow, job))) {
        expect(stepRun(step) ?? "", `${name} ${job}`).not.toContain("${{");
      }
    }
  });

  it("reads no secret and no npm token, and sets up no registry credentials", () => {
    expect(workflow).not.toMatch(
      /secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN|_authToken|registry-url|always-auth/i,
    );
  });

  it("calls npm publish only through the release script, which publishes the packed tarballs", () => {
    expect(workflow).not.toMatch(/\b(npm|pnpm|yarn) publish\b/);
  });

  it("lets no step continue past a failure", () => {
    expect(workflow).not.toContain("continue-on-error");
  });

  it("gives an OIDC token to the publish job of release.yml only", () => {
    const grants = jobNames(workflow).filter(
      (job) => jobPermissions(jobBlock(workflow, job))?.["id-token"] !== undefined,
    );
    expect(grants).toEqual(name === "release.yml" ? ["publish"] : []);
    expect(topLevel(workflow, "permissions")).toBe("{}");
  });
});

// The publish job installs nothing, so the release script it runs may import only Node's own modules
// and other files of this repository: no third-party code runs where the OIDC token can be asked for.
describe("the release script the publish job runs", () => {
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
    visit(join(ROOT, "scripts/release/run.ts"));
    expect(seen.size).toBeGreaterThan(5);
  });
});

describe("every workflow of the repository", () => {
  it("is never started by pull_request_target, and only release.yml asks for an OIDC token", () => {
    for (const file of readdirSync(WORKFLOWS)) {
      const text = read(file);
      expect(text, file).not.toContain("pull_request_target");
      if (file !== "release.yml") expect(text, file).not.toContain("id-token");
    }
  });
});

// The steps run, not only read: the digest step under the shell GitHub gives a step, and each job's
// publish step with the values its env gives, and npm a stub that records what it was asked.
describe("the release's steps, run", () => {
  const scratch: string[] = [];
  afterAll(() => {
    for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
  });

  function releaseFolder(): { temp: string; sums: string } {
    const temp = mkdtempSync(join(tmpdir(), "identgineer-release-run-"));
    scratch.push(temp);
    const release = join(temp, "release");
    mkdirSync(release);
    for (const directory of SHIPPED_PACKAGE_DIRECTORIES) {
      writeFixtureTarball(join(release, `identgineer-${directory}-1.2.3.tgz`), {
        "package.json": fixtureManifest(`${RELEASE_SETTINGS.scope}/${directory}`, {
          private: true,
        }),
      });
    }
    writeChecksums(release);
    return { temp, sums: digestOf(join(release, CHECKSUM_FILE)) };
  }

  function bash(script: string, environment: Record<string, string>) {
    const bin = join(environment.RUNNER_TEMP ?? "", "bin");
    mkdirSync(bin, { recursive: true });
    const record = join(environment.RUNNER_TEMP ?? "", "npm-calls");
    writeFileSync(join(bin, "npm"), stubNpm(record));
    chmodSync(join(bin, "npm"), 0o755);
    const run = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
      cwd: ROOT,
      encoding: "utf8",
      env: { PATH: `${bin}:${process.env.PATH ?? ""}`, ...environment },
    });
    const calls = existsSync(record)
      ? readFileSync(record, "utf8").split("\n").filter(Boolean)
      : [];
    return { run, calls };
  }

  /** The env of a step, with each expression replaced by the value the run would give it. */
  function environmentOf(step: string, values: Record<string, string>): Record<string, string> {
    return Object.fromEntries(
      Object.entries(stepMap(step, "env")).map(([key, value]) => {
        const expression = /^\$\{\{ (.+) \}\}$/.exec(value)?.[1];
        return [key, expression === undefined ? value : (values[expression] ?? "")];
      }),
    );
  }

  it(
    "the digest step writes the SHA-256 of the checksum file as the job's output",
    () => {
      const { temp, sums } = releaseFolder();
      const step =
        steps(jobBlock(PACK, "pack")).find((candidate) => stepId(candidate) === "sums") ?? "";
      const output = join(temp, "output");
      const { run } = bash(stepRun(step) ?? "", { RUNNER_TEMP: temp, GITHUB_OUTPUT: output });
      expect(run.status, run.stderr).toBe(0);
      expect(readFileSync(output, "utf8")).toBe(`sha256=${sums}\n`);
    },
    TIMEOUT,
  );

  it(
    "the dry-run job runs npm publish --dry-run of every tarball, and refuses nothing it should not",
    () => {
      const { temp, sums } = releaseFolder();
      const step = steps(jobBlock(PACK, "dry-run")).at(-1) ?? "";
      const { run, calls } = bash(stepRun(step) ?? "", {
        RUNNER_TEMP: temp,
        GITHUB_REF: "refs/pull/1/merge",
        ...environmentOf(step, { "needs.pack.outputs.sums": sums }),
      });
      expect(run.status, run.stderr).toBe(0);
      expect(calls).toHaveLength(SHIPPED_PACKAGE_DIRECTORIES.length);
      for (const call of calls)
        expect(call).toMatch(
          /^publish \S+\.tgz .*--dry-run --offline --userconfig \S+ --globalconfig \S+ $/,
        );
    },
    TIMEOUT,
  );

  it.each([
    { input: "true", dry: true, outcome: "runs a dry run" },
    { input: "false", dry: false, outcome: "is refused while the placeholders remain" },
  ])(
    "the publish job, started with dry-run $input, $outcome",
    ({ input, dry }) => {
      const { temp, sums } = releaseFolder();
      const step = steps(jobBlock(RELEASE, "publish")).at(-1) ?? "";
      const { run, calls } = bash(stepRun(step) ?? "", {
        RUNNER_TEMP: temp,
        GITHUB_REF: "refs/heads/main",
        ...environmentOf(step, { "inputs.dry-run": input, "needs.pack.outputs.sums": sums }),
      });
      if (dry) {
        expect(run.status, run.stderr).toBe(0);
        for (const call of calls) expect(call).toContain("--dry-run");
      } else {
        // The placeholders and the private flags are still there: nothing is published.
        expect(run.status).not.toBe(0);
        expect(run.stderr).toMatch(/placeholder/);
        expect(run.stderr).toMatch(/private/);
        expect(calls).toEqual([]);
      }
    },
    TIMEOUT,
  );
});
