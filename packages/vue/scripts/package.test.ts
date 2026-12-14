import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGE_DIRECTORY = fileURLToPath(new URL("..", import.meta.url));

interface Manifest {
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  peerDependenciesMeta?: Record<string, unknown>;
  devDependencies: Record<string, string>;
}

function readPackage(): Manifest {
  return JSON.parse(readFileSync(join(PACKAGE_DIRECTORY, "package.json"), "utf8")) as Manifest;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => join(entry.parentPath, entry.name));
}

describe("the package's dependencies", () => {
  it("asks only for vue, in the range it is tested against", () => {
    const { peerDependencies } = readPackage();
    expect(Object.keys(peerDependencies)).toEqual(["vue"]);
    expect(peerDependencies.vue).toBe("^3.5.42");
  });

  it("imports from vue alone: not its compiler, its server renderer or any of the packages under it", () => {
    const importers = sourceFiles(join(PACKAGE_DIRECTORY, "src"))
      .filter((file) => !file.endsWith(".test.ts"))
      .filter((file) => /from "(vue\/|@vue\/)/.test(readFileSync(file, "utf8")));
    expect(importers).toEqual([]);
  });

  it("keeps the components as an exact dependency, not a peer", () => {
    const { dependencies, peerDependencies } = readPackage();
    expect(dependencies["@identgineer/components"]).toBe("workspace:*");
    expect(peerDependencies).not.toHaveProperty("@identgineer/components");
  });

  it("develops against the newest Vue the range allows that the example is written for, pinned exactly", () => {
    const { devDependencies } = readPackage();
    expect(devDependencies.vue).toMatch(/^3\.5\.\d+$/);
    for (const [name, range] of Object.entries(devDependencies)) {
      expect(range, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});
