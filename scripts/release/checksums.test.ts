import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CHECKSUM_FILE, digestOf, verifyChecksums, writeChecksums } from "./checksums.ts";

const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function release(files: Readonly<Record<string, string>>): string {
  const directory = mkdtempSync(join(tmpdir(), "identgineer-checksums-"));
  scratch.push(directory);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(directory, name), body);
  return directory;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("the checksum file", () => {
  it("lists every file of the folder, sorted, in the format sha256sum -c reads", () => {
    const directory = release({ "b.tgz": "bee", "a.cdx.json": "ay" });
    writeChecksums(directory);
    expect(readFileSync(join(directory, CHECKSUM_FILE), "utf8")).toBe(
      `${sha256("ay")}  a.cdx.json\n${sha256("bee")}  b.tgz\n`,
    );
  });

  it("is verified whole: every file listed, matching, and the list itself the one the pack job wrote", () => {
    const directory = release({ "a.tgz": "one", "b.tgz": "two" });
    writeChecksums(directory);
    const expected = digestOf(join(directory, CHECKSUM_FILE));
    expect(verifyChecksums(directory, expected)).toEqual(["a.tgz", "b.tgz"]);
  });

  it("refuses a file that changed after it was listed", () => {
    const directory = release({ "a.tgz": "one" });
    writeChecksums(directory);
    const expected = digestOf(join(directory, CHECKSUM_FILE));
    writeFileSync(join(directory, "a.tgz"), "tampered");
    expect(() => verifyChecksums(directory, expected)).toThrow(/a\.tgz.*does not match/);
  });

  it("refuses a list that is not the one the pack job wrote, even when the files match it", () => {
    const directory = release({ "a.tgz": "one" });
    writeChecksums(directory);
    const expected = digestOf(join(directory, CHECKSUM_FILE));
    writeFileSync(join(directory, "a.tgz"), "swapped");
    writeChecksums(directory);
    expect(() => verifyChecksums(directory, expected)).toThrow(/SHA256SUMS.*not the one/);
  });

  it("refuses a file that is not listed, a listed file that is missing, and a folder", () => {
    const directory = release({ "a.tgz": "one" });
    writeChecksums(directory);
    const expected = digestOf(join(directory, CHECKSUM_FILE));
    writeFileSync(join(directory, "extra.tgz"), "stray");
    expect(() => verifyChecksums(directory, expected)).toThrow(/extra\.tgz.*not listed/);
    rmSync(join(directory, "extra.tgz"));
    mkdirSync(join(directory, "nested"));
    expect(() => verifyChecksums(directory, expected)).toThrow(/nested/);
    rmSync(join(directory, "nested"), { recursive: true });
    rmSync(join(directory, "a.tgz"));
    expect(() => verifyChecksums(directory, expected)).toThrow(/a\.tgz.*missing/);
  });

  it("refuses an expected digest that is absent or not a SHA-256", () => {
    const directory = release({ "a.tgz": "one" });
    writeChecksums(directory);
    expect(() => verifyChecksums(directory, "")).toThrow(/expected digest/);
    expect(() => verifyChecksums(directory, "abc")).toThrow(/expected digest/);
  });

  it("refuses a line it cannot read, such as a path that leaves the folder", () => {
    const directory = release({ "a.tgz": "one" });
    writeFileSync(join(directory, CHECKSUM_FILE), `${sha256("one")}  ../a.tgz\n`);
    expect(() => verifyChecksums(directory, digestOf(join(directory, CHECKSUM_FILE)))).toThrow(
      /line 1/,
    );
  });
});
