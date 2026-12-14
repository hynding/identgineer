import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ExampleManifest } from "./manifest.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
interface Manifest extends ExampleManifest {
  scripts: Record<string, string>;
}

const VITE_DEVELOPMENT_BUILD = "vite build --mode development --base /dev/ --outDir dist/dev";

describe.each([
  {
    name: "react",
    wrapper: "@identgineer/react",
    framework: ["react", "react-dom"],
    build: "vite build",
    developmentBuild: VITE_DEVELOPMENT_BUILD,
  },
  {
    name: "vue",
    wrapper: "@identgineer/vue",
    framework: ["vue"],
    build: "vite build",
    developmentBuild: VITE_DEVELOPMENT_BUILD,
  },
  {
    name: "angular",
    wrapper: "@identgineer/angular",
    framework: [
      "@angular/core",
      "@angular/forms",
      "@angular/platform-browser",
      "@angular/compiler",
    ],
    build: "ng build",
    // Nothing is checked on a development build of the Angular example: hydration is not claimed.
    developmentBuild: undefined,
  },
])("the manifest of examples/$name", ({ name, wrapper, framework, build, developmentBuild }) => {
  const folder = `../../examples/${name}`;
  const manifest = JSON.parse(read(`${folder}/package.json`)) as Manifest;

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
        wrapper,
        "@identgineer/tokens",
        "@identgineer/variations",
        ...framework,
      ]),
    );
  });

  it("takes the elements, and toast, from the wrappers: it neither depends on nor imports the components", () => {
    expect(manifest.dependencies).not.toHaveProperty("@identgineer/components");
    const importers = readdirSync(new URL(`${folder}/src`, import.meta.url))
      .filter((file) => /\.(tsx?|vue)$/.test(file))
      .filter((file) => read(`${folder}/src/${file}`).includes("@identgineer/components"));
    expect(importers).toEqual([]);
  });

  it("builds only the page for users in `build`: the development build of the test tooling has a script of its own", () => {
    // `NODE_ENV=development vite build` is a POSIX shell's syntax, and is not what `build` is for.
    expect(manifest.scripts.build).toBe(build);
    for (const [script, command] of Object.entries(manifest.scripts)) {
      expect(command, script).not.toMatch(/\bNODE_ENV=/);
    }
    expect(manifest.scripts["build:development"]).toBe(developmentBuild);
  });

  it("runs nothing when it is installed", () => {
    expect(
      Object.keys(manifest.scripts).filter((name) => /^(pre|post)?(install|prepare)$/.test(name)),
    ).toEqual([]);
    expect(manifest).not.toHaveProperty("pnpm");
  });
});
