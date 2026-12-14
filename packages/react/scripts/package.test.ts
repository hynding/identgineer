import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGE_DIRECTORY = fileURLToPath(new URL("..", import.meta.url));

function readPackage(): {
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  devDependencies: Record<string, string>;
} {
  return JSON.parse(readFileSync(join(PACKAGE_DIRECTORY, "package.json"), "utf8"));
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

describe("the package's dependencies", () => {
  it("asks only for react, and for @types/react if the app has types", () => {
    expect(Object.keys(readPackage().peerDependencies).sort()).toEqual(["@types/react", "react"]);
  });

  it("does not ask for react-dom, which no file imports", () => {
    const importers = sourceFiles(join(PACKAGE_DIRECTORY, "src"))
      .filter((file) => !file.endsWith(".test.ts"))
      .filter((file) => /from "react-dom/.test(readFileSync(file, "utf8")));
    expect(importers).toEqual([]);
  });

  it("keeps react-dom as a development dependency, which the tests render with", () => {
    expect(readPackage().devDependencies).toHaveProperty("react-dom");
  });

  it("keeps the components as an exact dependency, not a peer", () => {
    const { dependencies, peerDependencies } = readPackage();
    expect(dependencies["@identgineer/components"]).toBe("workspace:*");
    expect(peerDependencies).not.toHaveProperty("@identgineer/components");
  });
});
