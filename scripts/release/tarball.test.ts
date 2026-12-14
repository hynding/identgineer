import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { writeFixtureTarball } from "./fixture-tarball.ts";
import { readPackedManifest, readTarballEntry } from "./tarball.ts";

const scratch = mkdtempSync(join(tmpdir(), "identgineer-tarball-test-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function header(name: string, size: number, type: string): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0, "utf8");
  block.write(size.toString(8).padStart(11, "0"), 124, "utf8");
  block.write(type, 156, "utf8");
  block.write("ustar\u000000", 257, "binary");
  return block;
}

function padded(body: string): Buffer {
  const bytes = Buffer.from(body, "utf8");
  return Buffer.concat([bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
}

describe("reading a tarball", () => {
  it("reads a file a pack wrote, and the packed manifest", () => {
    const path = join(scratch, "a.tgz");
    writeFixtureTarball(path, {
      "package.json": JSON.stringify({ name: "@x/a", version: "1.0.0" }),
      "dist/index.js": "export {};\n",
    });
    const tarball = readFileSync(path);
    expect(readTarballEntry(tarball, "package/dist/index.js")?.toString("utf8")).toBe(
      "export {};\n",
    );
    expect(readPackedManifest(tarball)).toEqual({ name: "@x/a", version: "1.0.0" });
  });

  it("answers undefined for a file the tarball does not hold", () => {
    const path = join(scratch, "b.tgz");
    writeFixtureTarball(path, { "package.json": "{}" });
    expect(readTarballEntry(readFileSync(path), "package/missing.js")).toBeUndefined();
  });

  it("follows a pax header that renames the next entry, as npm does", () => {
    const manifest = JSON.stringify({ name: "@x/renamed", version: "2.0.0" });
    const decoy = JSON.stringify({ name: "@x/decoy", version: "0.0.0" });
    const record = "29 path=package/package.json\n";
    const tar = Buffer.concat([
      header("package/decoy.json", decoy.length, "0"),
      padded(decoy),
      header("PaxHeader/x", record.length, "x"),
      padded(record),
      header("package/other-name.json", manifest.length, "0"),
      padded(manifest),
      Buffer.alloc(1024),
    ]);
    expect(readPackedManifest(gzipSync(tar))).toEqual({ name: "@x/renamed", version: "2.0.0" });
  });

  it("refuses a tarball with no package.json, or two of them", () => {
    const path = join(scratch, "c.tgz");
    writeFixtureTarball(path, { "index.js": "" });
    expect(() => readPackedManifest(readFileSync(path))).toThrow(/package\/package\.json/);
    const twice = JSON.stringify({ name: "@x/a", version: "1.0.0" });
    const tar = Buffer.concat([
      header("package/package.json", twice.length, "0"),
      padded(twice),
      header("package/package.json", twice.length, "0"),
      padded(twice),
      Buffer.alloc(1024),
    ]);
    expect(() => readPackedManifest(gzipSync(tar))).toThrow(/more than once/);
  });
});
