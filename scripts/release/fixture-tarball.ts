import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Writes a gzipped tarball holding `package/<path>` for each file, as a pack would, for the tests. */
export function writeFixtureTarball(path: string, files: Readonly<Record<string, string>>): void {
  const staging = mkdtempSync(join(tmpdir(), "identgineer-fixture-"));
  try {
    for (const [file, body] of Object.entries(files)) {
      mkdirSync(dirname(join(staging, "package", file)), { recursive: true });
      writeFileSync(join(staging, "package", file), body);
    }
    const run = spawnSync("tar", ["-czf", path, "-C", staging, "package"], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`tar failed: ${run.stderr}`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** A packed manifest as the release reads it: a name, a version, and whatever else is given. */
export function fixtureManifest(
  name: string,
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({ name, version: "1.2.3", ...extra });
}

/**
 * A stand-in for npm, for the tests that run the release script: it prints a version new enough to
 * publish, answers `npm config get` from the user configuration it is given (the registry it names,
 * nothing for any other key), and appends every other call's arguments, one line each, to the file
 * the environment variable `variable` names.
 */
export function stubNpm(variable: string): string {
  return [
    "#!/bin/bash",
    'if [ "$1" = --version ]; then echo 11.21.3; exit 0; fi',
    'if [ "$1" = config ]; then',
    '  if [ "$3" = registry ] && [ "$4" = --userconfig ]; then sed -n "s/^registry=//p" "$5"; else echo undefined; fi',
    "  exit 0",
    "fi",
    `printf '%s ' "$@" >> "\${${variable}}"`,
    `echo >> "\${${variable}}"`,
    "",
  ].join("\n");
}
