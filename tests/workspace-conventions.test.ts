import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// fileURLToPath, not URL.pathname: pathname keeps percent-encoding, so a checkout path with a space would not resolve.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORKSPACE_PARENTS = ["packages", "apps"];

interface WorkspacePackage {
  directory: string;
  manifest: { name?: string; private?: boolean; engines?: { node?: string } };
}

function listWorkspacePackages(): WorkspacePackage[] {
  return WORKSPACE_PARENTS.flatMap((parent) =>
    readdirSync(join(ROOT, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
      .map((entry) => ({
        directory: entry.name,
        manifest: JSON.parse(
          readFileSync(join(ROOT, parent, entry.name, "package.json"), "utf8"),
        ) as WorkspacePackage["manifest"],
      })),
  );
}

describe("workspace conventions", () => {
  const workspacePackages = listWorkspacePackages();

  it("finds the workspace packages", () => {
    expect(workspacePackages.length).toBeGreaterThan(0);
  });

  it.each(workspacePackages)(
    "$directory is named @identgineer/<directory>",
    ({ directory, manifest }) => {
      expect(manifest.name).toBe(`@identgineer/${directory}`);
    },
  );

  it.each(workspacePackages)("$directory is private", ({ manifest }) => {
    expect(manifest.private).toBe(true);
  });
});

describe("the Node versions the workspace supports", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    engines?: { node?: string };
  };

  // Building the Angular package runs the Angular CLI, which refuses a Node older than 22.22.3, so
  // working on the repository needs that much.
  it("start at 22.22.3 for working on the repository, in package.json, the README and the getting-started page", () => {
    expect(manifest.engines?.node).toBe(">=22.22.3");
    expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain("Node.js 22.22.3 or newer");
    expect(
      readFileSync(join(ROOT, "apps/site/src/content/pages/getting-started.ts"), "utf8"),
    ).toContain('"Node.js 22.22.3 or newer"');
  });

  // What a published package states is what its users need, not what building the repository needs,
  // and nothing a package runs needs more than the 22.13 it has always stated (stated, not run: CI
  // runs the newest Node 22). One floor for all, so no package can claim an older Node or add an
  // engine of its own; the Angular package's README says Angular itself needs 22.22.3.
  it("are the same wherever a package states them, starting at 22.13, so no package can claim an older Node or add an engine of its own", () => {
    const stating = listWorkspacePackages().filter(({ manifest }) => "engines" in manifest);
    expect(stating.map(({ manifest: { engines } }) => engines)).toEqual(
      stating.map(() => ({ node: ">=22.13" })),
    );
  });
});
