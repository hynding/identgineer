import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

/** The file `--record <file>` asks the gate to write once every tarball has passed, if asked. */
export function recordPath(argv: readonly string[]): string | undefined {
  const at = argv.indexOf("--record");
  if (at === -1) return undefined;
  const path = argv[at + 1];
  if (path === undefined || path.startsWith("--"))
    throw new Error("--record needs a file to write");
  return path;
}

/**
 * Each package the gate checked, with the SHA-256 of the tarball it checked. The release packs again
 * and publishes only bytes that match, so what is published is what passed the gate.
 */
export function gatedRecord(tarballs: readonly { name: string; tarball: string }[]): string {
  const record = Object.fromEntries(
    tarballs.map(({ name, tarball }) => [
      name,
      createHash("sha256").update(readFileSync(tarball)).digest("hex"),
    ]),
  );
  return `${JSON.stringify(record, null, 2)}\n`;
}

/**
 * Writes the record to `path` when one was asked for and the gate found no problem, and says whether
 * it did: the release packs only from a record, so a gate that failed must leave none.
 */
export function writeGatedRecord(
  path: string | undefined,
  problemCount: number,
  tarballs: readonly { name: string; tarball: string }[],
): boolean {
  if (path === undefined || problemCount !== 0) return false;
  writeFileSync(path, gatedRecord(tarballs));
  return true;
}
