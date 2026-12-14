import { describe, expect, it } from "vitest";
import { exampleManifest, installArguments, type ExampleManifest } from "./manifest.ts";

const BASE: ExampleManifest = {
  name: "identgineer-react-example",
  version: "0.0.0",
  private: true,
  dependencies: {
    "@identgineer/react": "0.0.0",
    "@identgineer/tokens": "0.0.0",
    react: "19.3.1",
    "react-dom": "19.3.1",
  },
  devDependencies: { "@types/react": "19.3.3", "@types/react-dom": "19.3.0", vite: "8.4.2" },
};
const TARBALLS = {
  "@identgineer/react": "/work/tarballs/identgineer-react-0.0.0.tgz",
  "@identgineer/tokens": "/work/tarballs/identgineer-tokens-0.0.0.tgz",
  "@identgineer/components": "/work/tarballs/identgineer-components-0.0.0.tgz",
};

const VUE_BASE: ExampleManifest = {
  name: "identgineer-vue-example",
  version: "0.0.0",
  private: true,
  dependencies: { "@identgineer/vue": "0.0.0", vue: "3.5.47" },
  devDependencies: { vite: "8.4.2", "vue-tsc": "3.4.1" },
};
const VUE_TARBALLS = { "@identgineer/vue": "/work/tarballs/identgineer-vue-0.0.0.tgz" };

const ANGULAR_FRAMEWORK = ["common", "compiler", "core", "forms", "platform-browser"];
const ANGULAR_BASE: ExampleManifest = {
  name: "identgineer-angular-example",
  version: "0.0.0",
  private: true,
  dependencies: {
    "@identgineer/angular": "0.0.0",
    ...Object.fromEntries(ANGULAR_FRAMEWORK.map((name) => [`@angular/${name}`, "22.3.3"])),
  },
  devDependencies: {
    "@angular/build": "22.3.1",
    "@angular/cli": "22.3.1",
    "@angular/compiler-cli": "22.3.3",
  },
};
const ANGULAR_TARBALLS = { "@identgineer/angular": "/work/tarballs/identgineer-angular-0.0.0.tgz" };

describe("exampleManifest", () => {
  it("installs every @identgineer package from its tarball, and the ones they need too", () => {
    const manifest = exampleManifest(BASE, "react", "19", TARBALLS);
    expect(manifest.dependencies["@identgineer/react"]).toBe(
      "file:/work/tarballs/identgineer-react-0.0.0.tgz",
    );
    expect(manifest.dependencies["@identgineer/tokens"]).toBe(
      "file:/work/tarballs/identgineer-tokens-0.0.0.tgz",
    );
    // A package the wrapper depends on is not a dependency of the example, and has no other source.
    expect(manifest.pnpm.overrides).toEqual({
      "@identgineer/react": "file:/work/tarballs/identgineer-react-0.0.0.tgz",
      "@identgineer/tokens": "file:/work/tarballs/identgineer-tokens-0.0.0.tgz",
      "@identgineer/components": "file:/work/tarballs/identgineer-components-0.0.0.tgz",
    });
  });

  it("keeps the versions the example pins for React 19", () => {
    const manifest = exampleManifest(BASE, "react", "19", TARBALLS);
    expect(manifest.dependencies.react).toBe("19.3.1");
    expect(manifest.devDependencies["@types/react"]).toBe("19.3.3");
    expect(manifest.devDependencies.vite).toBe("8.4.2");
  });

  it("pins React 18, its renderer and its types together", () => {
    const manifest = exampleManifest(BASE, "react", "18", TARBALLS);
    expect(manifest.dependencies.react).toBe("18.3.1");
    expect(manifest.dependencies["react-dom"]).toBe("18.3.1");
    expect(manifest.devDependencies["@types/react"]).toMatch(/^18\.3\.\d+$/);
    expect(manifest.devDependencies["@types/react-dom"]).toMatch(/^18\.3\.\d+$/);
  });

  it("keeps the Vue the example pins for the version it is written for, and pins the floor of the range", () => {
    expect(exampleManifest(VUE_BASE, "vue", "3.5.47", VUE_TARBALLS).dependencies.vue).toBe(
      "3.5.47",
    );
    const floor = exampleManifest(VUE_BASE, "vue", "3.5.42", VUE_TARBALLS);
    expect(floor.dependencies.vue).toBe("3.5.42");
    expect(floor.devDependencies["vue-tsc"]).toBe("3.4.1");
  });

  it("pins the floor of Angular's range for every package of the framework and its compiler, and keeps the toolchain", () => {
    const floor = exampleManifest(ANGULAR_BASE, "angular", "22.0.2", ANGULAR_TARBALLS);
    for (const name of ANGULAR_FRAMEWORK) {
      expect(floor.dependencies[`@angular/${name}`], name).toBe("22.0.2");
    }
    expect(floor.devDependencies).toEqual({
      "@angular/build": "22.3.1",
      "@angular/cli": "22.3.1",
      "@angular/compiler-cli": "22.0.2",
    });
    const newest = exampleManifest(ANGULAR_BASE, "angular", "22.3.3", ANGULAR_TARBALLS);
    expect(newest.dependencies["@angular/core"]).toBe("22.3.3");
    expect(newest.devDependencies["@angular/compiler-cli"]).toBe("22.3.3");
  });

  it("pins every version exactly, and allows no install script to run", () => {
    const cases = [
      ["react", "18", BASE, TARBALLS],
      ["react", "19", BASE, TARBALLS],
      ["vue", "3.5.42", VUE_BASE, VUE_TARBALLS],
      ["vue", "3.5.47", VUE_BASE, VUE_TARBALLS],
      ["angular", "22.0.2", ANGULAR_BASE, ANGULAR_TARBALLS],
      ["angular", "22.3.3", ANGULAR_BASE, ANGULAR_TARBALLS],
    ] as const;
    for (const [name, variant, base, tarballs] of cases) {
      const manifest = exampleManifest(base, name, variant, tarballs);
      const ranges = [
        ...Object.entries(manifest.dependencies),
        ...Object.entries(manifest.devDependencies),
      ].filter(([dependency]) => !dependency.startsWith("@identgineer/"));
      for (const [dependency, range] of ranges) {
        expect(range, `${name} ${variant} ${dependency}`).toMatch(/^\d+\.\d+\.\d+$/);
      }
      expect(manifest.pnpm).not.toHaveProperty("onlyBuiltDependencies");
    }
  });

  it("names the tarball that is missing for a package the example asks for", () => {
    expect(() => exampleManifest(BASE, "react", "19", { "@identgineer/tokens": "/x.tgz" })).toThrow(
      /@identgineer\/react.*no tarball/,
    );
  });

  it("refuses a variant it does not test", () => {
    expect(() => exampleManifest(BASE, "react", "17", TARBALLS)).toThrow(/React 17.*18 or 19/);
    expect(() => exampleManifest(VUE_BASE, "vue", "3.4.38", VUE_TARBALLS)).toThrow(
      /Vue 3\.4\.38.*3\.5\.42 or 3\.5\.47/,
    );
  });
});

describe("installArguments", () => {
  it("installs outside the workspace, and takes no version newer than three days", () => {
    expect(installArguments()).toEqual([
      "install",
      "--ignore-workspace",
      "--no-frozen-lockfile",
      "--config.minimum-release-age=4320",
    ]);
  });
});
