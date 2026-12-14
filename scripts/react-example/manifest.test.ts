import { describe, expect, it } from "vitest";
import {
  exampleManifest,
  installArguments,
  REACT_MAJORS,
  type ExampleManifest,
} from "./manifest.ts";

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

describe("exampleManifest", () => {
  it("installs every @identgineer package from its tarball, and the ones they need too", () => {
    const manifest = exampleManifest(BASE, "19", TARBALLS);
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
    const manifest = exampleManifest(BASE, "19", TARBALLS);
    expect(manifest.dependencies.react).toBe("19.3.1");
    expect(manifest.devDependencies["@types/react"]).toBe("19.3.3");
    expect(manifest.devDependencies.vite).toBe("8.4.2");
  });

  it("pins React 18, its renderer and its types together", () => {
    const manifest = exampleManifest(BASE, "18", TARBALLS);
    expect(manifest.dependencies.react).toBe("18.3.1");
    expect(manifest.dependencies["react-dom"]).toBe("18.3.1");
    expect(manifest.devDependencies["@types/react"]).toMatch(/^18\.3\.\d+$/);
    expect(manifest.devDependencies["@types/react-dom"]).toMatch(/^18\.3\.\d+$/);
  });

  it("pins every version exactly, and allows no install script to run", () => {
    for (const major of REACT_MAJORS) {
      const manifest = exampleManifest(BASE, major, TARBALLS);
      const ranges = [
        ...Object.entries(manifest.dependencies),
        ...Object.entries(manifest.devDependencies),
      ].filter(([name]) => !name.startsWith("@identgineer/"));
      for (const [name, range] of ranges) expect(range, name).toMatch(/^\d+\.\d+\.\d+$/);
      expect(manifest.pnpm).not.toHaveProperty("onlyBuiltDependencies");
    }
  });

  it("names the tarball that is missing for a package the example asks for", () => {
    expect(() => exampleManifest(BASE, "19", { "@identgineer/tokens": "/x.tgz" })).toThrow(
      /@identgineer\/react.*no tarball/,
    );
  });

  it("refuses a React major it does not test", () => {
    expect(() => exampleManifest(BASE, "17", TARBALLS)).toThrow(/React 17.*18 or 19/);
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
