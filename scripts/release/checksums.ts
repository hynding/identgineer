import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Written beside the tarballs and SBOMs, in the format `sha256sum -c` reads. */
export const CHECKSUM_FILE = "SHA256SUMS";

const SHA256 = /^[0-9a-f]{64}$/;
const LINE = /^([0-9a-f]{64}) {2}([A-Za-z0-9@._-]+)$/;

export function digestOf(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function releaseFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .map((entry) => {
      if (!entry.isFile()) {
        throw new Error(
          `${entry.name} in ${directory} is not a file: a release folder holds files`,
        );
      }
      return entry.name;
    })
    .filter((name) => name !== CHECKSUM_FILE)
    .sort();
}

/** Lists every file of the folder with its SHA-256, and returns the text it wrote. */
export function writeChecksums(directory: string): string {
  const text = releaseFiles(directory)
    .map((name) => `${digestOf(join(directory, name))}  ${name}\n`)
    .join("");
  writeFileSync(join(directory, CHECKSUM_FILE), text);
  return text;
}

/**
 * Checks a release folder against its checksum file, and the checksum file against the digest the
 * pack job reported, so a file changed or added between the jobs is refused. Returns the files.
 */
export function verifyChecksums(directory: string, expectedDigest: string): string[] {
  if (!SHA256.test(expectedDigest)) {
    throw new Error("the expected digest of SHA256SUMS is missing or is not a SHA-256");
  }
  if (digestOf(join(directory, CHECKSUM_FILE)) !== expectedDigest) {
    throw new Error(`${CHECKSUM_FILE} is not the one the pack job wrote (its digest differs)`);
  }
  const listed = new Map<string, string>();
  readFileSync(join(directory, CHECKSUM_FILE), "utf8")
    .split("\n")
    .forEach((line, index) => {
      if (line === "") return;
      const match = LINE.exec(line);
      if (match?.[1] === undefined || match[2] === undefined || match[2].startsWith(".")) {
        throw new Error(
          `${CHECKSUM_FILE} line ${String(index + 1)} is not "<sha256>  <file name>"`,
        );
      }
      listed.set(match[2], match[1]);
    });
  const present = releaseFiles(directory);
  for (const name of present) {
    if (!listed.has(name)) throw new Error(`${name} is not listed in ${CHECKSUM_FILE}`);
  }
  for (const [name, digest] of listed) {
    if (!present.includes(name))
      throw new Error(`${name} is listed in ${CHECKSUM_FILE} but missing`);
    if (digestOf(join(directory, name)) !== digest) {
      throw new Error(`${name} does not match its checksum in ${CHECKSUM_FILE}`);
    }
  }
  return present;
}
