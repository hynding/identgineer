import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { gatedRecord, recordPath, writeGatedRecord } from "../tarball-gate/record.ts";
import {
  packageDirectory,
  packageName,
  SHIPPED_PACKAGE_DIRECTORIES,
} from "../tarball-gate/packages.ts";
import { CHECKSUM_FILE, digestOf } from "./checksums.ts";
import { packRelease, workspacePackages } from "./pack.ts";
import type { CycloneDxBom } from "./sbom.ts";
import { readPackedManifest, tarballFileName } from "./tarball.ts";

const CLI = fileURLToPath(new URL("run.ts", import.meta.url));
const TIMEOUT = 120_000;
const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), "identgineer-pack-"));
  scratch.push(directory);
  return directory;
}

/** What the gate records: each package packed once, by name, with the SHA-256 of its tarball. */
function gateRecord(): Record<string, string> {
  const destination = temporary();
  return Object.fromEntries(
    SHIPPED_PACKAGE_DIRECTORIES.map((directory) => {
      const before = new Set(readdirSync(destination));
      const run = spawnSync("pnpm", ["pack", "--pack-destination", destination], {
        cwd: packageDirectory(directory),
        encoding: "utf8",
      });
      if (run.status !== 0) throw new Error(run.stderr);
      const file = readdirSync(destination).find((name) => !before.has(name)) ?? "";
      return [packageName(directory), digestOf(join(destination, file))];
    }),
  );
}

describe("the gate's record of what it checked", () => {
  it("is asked for with --record <file>, and refuses --record with no file", () => {
    expect(recordPath(["--update"])).toBeUndefined();
    expect(recordPath(["--record", "/tmp/gated.json"])).toBe("/tmp/gated.json");
    expect(() => recordPath(["--record"])).toThrow(/--record/);
    expect(() => recordPath(["--record", "--update"])).toThrow(/--record/);
  });

  it("names each package with the SHA-256 of the tarball the gate packed", () => {
    const directory = temporary();
    writeFileSync(join(directory, "a.tgz"), "a");
    expect(JSON.parse(gatedRecord([{ name: "@x/a", tarball: join(directory, "a.tgz") }]))).toEqual({
      "@x/a": createHash("sha256").update("a").digest("hex"),
    });
  });

  it("is written only when the gate found no problem, so a failing gate leaves nothing to pack from", () => {
    const directory = temporary();
    writeFileSync(join(directory, "a.tgz"), "a");
    const tarballs = [{ name: "@x/a", tarball: join(directory, "a.tgz") }];
    const failed = join(directory, "failed.json");
    expect(writeGatedRecord(failed, 1, tarballs)).toBe(false);
    expect(existsSync(failed)).toBe(false);
    const passed = join(directory, "passed.json");
    expect(writeGatedRecord(passed, 0, tarballs)).toBe(true);
    expect(readFileSync(passed, "utf8")).toBe(gatedRecord(tarballs));
    expect(writeGatedRecord(undefined, 0, tarballs)).toBe(false);
  });
});

describe("packing the release", () => {
  it(
    "packs every shipped package once, the same bytes the gate checked, with an SBOM each and the checksums of all",
    () => {
      const out = join(temporary(), "release");
      const packed = packRelease({ outDirectory: out, gated: gateRecord() });
      const files = readdirSync(out).sort();
      const tarballs = files.filter((file) => file.endsWith(".tgz"));
      expect(tarballs).toHaveLength(SHIPPED_PACKAGE_DIRECTORIES.length);
      expect(files.filter((file) => file.endsWith(".cdx.json"))).toHaveLength(tarballs.length);
      expect(files).toContain(CHECKSUM_FILE);
      expect(files).toHaveLength(tarballs.length * 2 + 1);
      expect(packed.map((entry) => entry.name)).toEqual(
        SHIPPED_PACKAGE_DIRECTORIES.map(packageName),
      );
      const sums = readFileSync(join(out, CHECKSUM_FILE), "utf8");
      for (const file of files.filter((name) => name !== CHECKSUM_FILE)) {
        expect(sums).toContain(`${digestOf(join(out, file))}  ${file}\n`);
      }
      for (const tarball of tarballs) {
        const bytes = readFileSync(join(out, tarball));
        const manifest = readPackedManifest(bytes);
        expect(tarball).toBe(tarballFileName(manifest.name, manifest.version));
        const sbom = JSON.parse(
          readFileSync(join(out, tarball.replace(/\.tgz$/, ".cdx.json")), "utf8"),
        ) as CycloneDxBom;
        expect(sbom.metadata.component.hashes).toEqual([
          { alg: "SHA-512", content: createHash("sha512").update(bytes).digest("hex") },
        ]);
      }
    },
    TIMEOUT,
  );

  it(
    "refuses a tarball that is not the one the gate checked, and one the gate did not check",
    () => {
      const gated = gateRecord();
      const [first, second] = SHIPPED_PACKAGE_DIRECTORIES.map(packageName);
      expect(() =>
        packRelease({
          outDirectory: join(temporary(), "release"),
          gated: { ...gated, [first ?? ""]: "0".repeat(64) },
        }),
      ).toThrow(new RegExp(`${first ?? ""}.*not the tarball the gate checked`));
      const withoutSecond = Object.fromEntries(
        Object.entries(gated).filter(([name]) => name !== second),
      );
      expect(() =>
        packRelease({ outDirectory: join(temporary(), "release"), gated: withoutSecond }),
      ).toThrow(new RegExp(`${second ?? ""}.*not checked by the gate`));
    },
    TIMEOUT,
  );

  it("refuses a folder that already holds something", () => {
    const out = temporary();
    writeFileSync(join(out, "stale.tgz"), "old");
    expect(() => packRelease({ outDirectory: out, gated: {} })).toThrow(/not empty/);
  });

  it(
    "runs as `node scripts/release/run.ts pack <folder> --gated <record>`",
    () => {
      const work = temporary();
      const record = join(work, "gated.json");
      writeFileSync(record, JSON.stringify(gateRecord()));
      const out = join(work, "release");
      const run = spawnSync(process.execPath, [CLI, "pack", out, "--gated", record], {
        encoding: "utf8",
      });
      expect(run.status, run.stderr).toBe(0);
      expect(readdirSync(out)).toContain(CHECKSUM_FILE);
      const missing = spawnSync(process.execPath, [CLI, "pack", join(work, "other")], {
        encoding: "utf8",
      });
      expect(missing.status).not.toBe(0);
      expect(missing.stderr).toMatch(/--gated/);
    },
    TIMEOUT,
  );
});

describe("the workspace packages an SBOM resolves", () => {
  it("names pnpm-workspace.yaml in what its reader refuses there", () => {
    const root = mkdtempSync(join(tmpdir(), "workspace-"));
    try {
      writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/* # why\n");
      expect(() => workspacePackages(root)).toThrow(
        "pnpm-workspace.yaml line 2: a comment after a value",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("are every package of pnpm-workspace.yaml, by importer path", () => {
    const packages = workspacePackages();
    for (const directory of SHIPPED_PACKAGE_DIRECTORIES) {
      expect(packages.get(`packages/${directory}`)?.name).toBe(packageName(directory));
    }
    expect(packages.get("apps/site")?.name).toBe("@identgineer/site");
  });
});
