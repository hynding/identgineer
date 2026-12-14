// The release's steps, as the workflows run them (docs/PUBLISHING.md):
//   node scripts/release/run.ts publish <release folder>
//     env DRY_RUN ("true" unless exactly "false"), EXPECTED_SUMS (the pack job's digest of SHA256SUMS),
//     GITHUB_REF (set by GitHub Actions)
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { dryRunFrom, publishRelease } from "./publish.ts";
import { RELEASE_SETTINGS } from "./settings.ts";

const [command, directory] = process.argv.slice(2);

function runCommand(name: string, args: readonly string[]) {
  // Only a version is read back; npm's own output (the file list of each tarball) goes to the log.
  const captured = args[0] === "--version";
  const result = spawnSync(name, args, {
    encoding: "utf8",
    stdio: ["ignore", captured ? "pipe" : "inherit", "inherit"],
  });
  return { status: result.status, stdout: captured ? result.stdout : "" };
}

try {
  if (directory === undefined) throw new Error("usage: run.ts <publish> <release folder>");
  switch (command) {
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
    default:
      throw new Error(`unknown release step ${JSON.stringify(command)}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
