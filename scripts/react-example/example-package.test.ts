import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ExampleManifest } from "./manifest.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const manifest = JSON.parse(read("../../examples/react/package.json")) as ExampleManifest & {
  scripts: Record<string, string>;
};

describe("the manifest of examples/react", () => {
  it("is private, so that it can be neither published nor mistaken for a package", () => {
    expect(manifest.private).toBe(true);
  });

  it("is not a member of the workspace, which would resolve the packages to their source", () => {
    expect(read("../../pnpm-workspace.yaml")).not.toMatch(/examples/);
  });

  it("asks for the packages by the version the tarballs carry, and pins everything else exactly", () => {
    const all = { ...manifest.dependencies, ...manifest.devDependencies };
    for (const [name, range] of Object.entries(all)) {
      if (name.startsWith("@identgineer/")) expect(range, name).toBe("0.0.0");
      else expect(range, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it("uses the wrappers and the packages the page itself imports", () => {
    expect(Object.keys(manifest.dependencies)).toEqual(
      expect.arrayContaining([
        "@identgineer/react",
        "@identgineer/tokens",
        "@identgineer/variations",
        "react",
        "react-dom",
      ]),
    );
  });

  it("takes the elements, and toast, from the wrappers: it neither depends on nor imports the components", () => {
    expect(manifest.dependencies).not.toHaveProperty("@identgineer/components");
    const importers = readdirSync(new URL("../../examples/react/src", import.meta.url))
      .filter((name) => /\.tsx?$/.test(name))
      .filter((name) =>
        read(`../../examples/react/src/${name}`).includes("@identgineer/components"),
      );
    expect(importers).toEqual([]);
  });

  it("runs nothing when it is installed", () => {
    expect(
      Object.keys(manifest.scripts).filter((name) => /^(pre|post)?(install|prepare)$/.test(name)),
    ).toEqual([]);
    expect(manifest).not.toHaveProperty("pnpm");
  });
});
