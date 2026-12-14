// The release's steps, as the workflows run them (docs/PUBLISHING.md):
//   node scripts/release/run.ts pack <release folder> --gated <file the gate's --record wrote>
//   node scripts/release/run.ts publish <release folder>
//     env DRY_RUN ("true" unless exactly "false"), EXPECTED_SUMS (the pack job's digest of SHA256SUMS),
//     GITHUB_REF (set by GitHub Actions)
//   node scripts/release/run.ts github-release <release folder>
//     env DRY_RUN, EXPECTED_SUMS, and GITHUB_REF, GITHUB_SHA, GITHUB_RUN_NUMBER (set by GitHub Actions);
//     gh reads GH_TOKEN
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { githubRelease } from "./github-release.ts";
import { packRelease } from "./pack.ts";
import { dryRunFrom, publishRelease } from "./publish.ts";
import { RELEASE_SETTINGS } from "./settings.ts";

const [command, directory, ...options] = process.argv.slice(2);

function gatedRecordFile(): string {
  const at = options.indexOf("--gated");
  const file = at === -1 ? undefined : options[at + 1];
  if (file === undefined)
    throw new Error("pack needs --gated <the file the gate's --record wrote>");
  return file;
}

function runCommand(name: string, args: readonly string[], options?: { readonly cwd: string }) {
  // npm's answers (its version, its configuration, the registry's) are read back; what it and gh
  // print while they publish (the file list of each tarball) goes to the log.
  const captured = name === "npm" && args[0] !== "publish";
  const result = spawnSync(name, args, {
    cwd: options?.cwd,
    encoding: "utf8",
    stdio: ["ignore", captured ? "pipe" : "inherit", "inherit"],
  });
  return { status: result.status, stdout: captured ? result.stdout : "" };
}

try {
  if (directory === undefined)
    throw new Error("usage: run.ts <pack|publish|github-release> <release folder>");
  switch (command) {
    case "pack":
      for (const { name, file } of packRelease({
        outDirectory: resolve(directory),
        gated: JSON.parse(readFileSync(gatedRecordFile(), "utf8")) as Record<string, string>,
      })) {
        console.log(`${name}: ${file}, the tarball the gate checked`);
      }
      break;
    case "publish":
      publishRelease({
        directory: resolve(directory),
        dryRun: dryRunFrom(process.env.DRY_RUN),
        expectedSums: process.env.EXPECTED_SUMS ?? "",
        ref: process.env.GITHUB_REF,
        environment: process.env,
        settings: RELEASE_SETTINGS,
        run: runCommand,
        log: (line) => {
          console.log(line);
        },
      });
      break;
    case "github-release":
      githubRelease({
        directory: resolve(directory),
        dryRun: dryRunFrom(process.env.DRY_RUN),
        expectedSums: process.env.EXPECTED_SUMS ?? "",
        ref: process.env.GITHUB_REF,
        sha: process.env.GITHUB_SHA,
        runNumber: process.env.GITHUB_RUN_NUMBER,
        settings: RELEASE_SETTINGS,
        run: runCommand,
        log: (line) => {
          console.log(line);
        },
      });
      break;
    default:
      throw new Error(`unknown release step ${JSON.stringify(command)}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
