import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { installArguments, MINIMUM_RELEASE_AGE_MINUTES } from "../scripts/example/manifest.ts";

// What may be installed, from where, and what may run while it is: one lockfile, installs that only
// follow it, exact versions, no install script that is not on a reviewed list, no package younger than
// a few days when the lockfile changes, and nothing from outside the registry.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const LOCKFILE = read("pnpm-lock.yaml");

/** The registries a package may come from. npm's public registry is pnpm's default and the only one. */
const ALLOWED_REGISTRIES = ["https://registry.npmjs.org/"];

/** Packages whose install scripts may run. None: the four that have one are listed as ignored, with why. */
const ALLOWED_BUILDS: readonly string[] = [];
const IGNORED_BUILDS = ["@parcel/watcher", "esbuild", "lmdb", "msgpackr-extract"];

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

const trackedFiles = (): string[] => {
  const run = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout.split("\0").filter(Boolean);
};

/** A top-level setting of pnpm-workspace.yaml: a scalar, or the items of a block list. */
function workspaceSetting(name: string): string | string[] | undefined {
  const text = read("pnpm-workspace.yaml");
  const found = new RegExp(`^${name}:(.*)\\n((?:(?: {2}- .*|\\s*#.*)?\\n)*)`, "m").exec(text);
  if (found === null) return undefined;
  const value = (found[1] ?? "").replace(/\s#.*$/, "").trim();
  if (value !== "") return value === "[]" ? [] : value;
  return [...(found[2] ?? "").matchAll(/^ {2}- ("?)([^"\s#]+)\1/gm)].map((item) => item[2] ?? "");
}

interface Manifest {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  pnpm?: Record<string, unknown>;
}

const manifestPaths = (): string[] => [
  "package.json",
  ...["packages", "apps", "examples"].flatMap((parent) =>
    readdirSync(join(ROOT, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}/package.json`),
  ),
];
const manifests = (): [string, Manifest][] =>
  manifestPaths().map((path) => [path, JSON.parse(read(path)) as Manifest]);

describe("the lockfile", () => {
  it("is the only one: pnpm-lock.yaml at the root, and no npm, yarn or bun lockfile anywhere", () => {
    const lockfiles = trackedFiles().filter((path) =>
      /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?)$/.test(
        path,
      ),
    );
    expect(lockfiles).toEqual(["pnpm-lock.yaml"]);
  });

  it("resolves every package by its registry integrity: no tarball URL, git repository or directory", () => {
    const resolutions = [...LOCKFILE.matchAll(/^ {4}resolution: (.*)$/gm)].map((m) => m[1] ?? "");
    expect(resolutions.length).toBeGreaterThan(100);
    for (const resolution of resolutions) {
      expect(resolution).toMatch(/^\{integrity: sha512-[A-Za-z0-9+/]+={0,2}\}$/);
    }
    expect(LOCKFILE).not.toMatch(/^\s+version: (?:file:|git|https?:)/m);
  });

  it("names no URL but the allowed registries, outside a deprecation message", () => {
    for (const line of LOCKFILE.split("\n")) {
      if (/^\s+deprecated: /.test(line)) continue;
      for (const [url] of line.matchAll(/\b[a-z][a-z+.-]*:\/\/[^\s'",}]+/g)) {
        expect(
          ALLOWED_REGISTRIES.some((registry) => url.startsWith(registry)),
          `${url} in "${line.trim()}"`,
        ).toBe(true);
      }
    }
  });

  it("is installed from the default registry: no .npmrc chooses another or holds a credential", () => {
    const npmrcs = trackedFiles().filter((path) => /(?:^|\/)\.npmrc$/.test(path));
    expect(npmrcs).toEqual([".npmrc"]);
    expect(read(".npmrc").split("\n").filter(Boolean)).toEqual(["engine-strict=true"]);
  });
});

describe("every manifest", () => {
  // Exact versions, so what is installed is what the lockfile and a review saw; the workspace's own
  // packages by workspace range, and an alias only to an exact version.
  const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
  const WORKSPACE = /^workspace:[*^]$/;
  const ALIAS = /^npm:(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+$/;

  it.each(manifestPaths())(
    "%s asks for exact versions, the workspace's packages by workspace range",
    (path) => {
      const manifest = JSON.parse(read(path)) as Manifest;
      for (const field of ["dependencies", "devDependencies", "optionalDependencies"] as const) {
        for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
          const allowed = name.startsWith("@identgineer/")
            ? EXACT.test(spec) || WORKSPACE.test(spec)
            : EXACT.test(spec) || ALIAS.test(spec);
          expect(allowed, `${path} ${field} ${name}: ${spec}`).toBe(true);
        }
      }
    },
  );

  it.each(manifestPaths())("%s takes no dependency from a URL, git or a path", (path) => {
    const manifest = JSON.parse(read(path)) as Manifest;
    for (const field of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ] as const) {
      for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
        expect(spec, `${path} ${field} ${name}`).not.toMatch(
          /^(?:git|git\+|github:|gitlab:|bitbucket:|https?:|file:|link:|portal:)|\.tgz$|^[\w.-]+\/[\w.-]+(?:#|$)/,
        );
      }
    }
  });

  it("overrides only to exact versions", () => {
    const overrides = (JSON.parse(read("package.json")) as Manifest).pnpm?.overrides ?? {};
    for (const [name, spec] of Object.entries(overrides as Record<string, string>)) {
      expect(spec, name).toMatch(EXACT);
    }
  });

  it("leaves pnpm's settings to pnpm-workspace.yaml, so there is one place to review them", () => {
    for (const [path, manifest] of manifests()) {
      expect(Object.keys(manifest.pnpm ?? {}), path).toEqual(
        path === "package.json" ? ["overrides"] : [],
      );
    }
  });
});

describe("pnpm's settings (pnpm-workspace.yaml)", () => {
  it("lets no dependency run an install script but the reviewed ones, and fails an install that meets an unreviewed one", () => {
    expect(workspaceSetting("onlyBuiltDependencies")).toEqual(ALLOWED_BUILDS);
    expect(workspaceSetting("strictDepBuilds")).toBe("true");
    expect(workspaceSetting("neverBuiltDependencies")).toBeUndefined();
    expect(workspaceSetting("onlyBuiltDependenciesFile")).toBeUndefined();
    expect(workspaceSetting("dangerouslyAllowAllBuilds")).toBeUndefined();
  });

  it("names each dependency whose install script is skipped, with why it is not needed, and only ones the lockfile has", () => {
    expect(workspaceSetting("ignoredBuiltDependencies")).toEqual(IGNORED_BUILDS);
    const text = read("pnpm-workspace.yaml");
    for (const name of IGNORED_BUILDS) {
      // The reason is a comment line of its own above the entry: the release reads this file with
      // the lockfile's parser, which takes comment lines but no comment after a value.
      expect(text, name).toMatch(
        new RegExp(`^ {2}# \\S.{20,}\\n {2}- "?${escapeRegExp(name)}"?$`, "m"),
      );
      expect(LOCKFILE, name).toMatch(new RegExp(`^ {2}'?${escapeRegExp(name)}@`, "m"));
    }
  });

  it("takes no version younger than the example installs take, and excepts no package", () => {
    expect(MINIMUM_RELEASE_AGE_MINUTES).toBeGreaterThanOrEqual(1440);
    expect(workspaceSetting("minimumReleaseAge")).toBe(String(MINIMUM_RELEASE_AGE_MINUTES));
    expect(workspaceSetting("minimumReleaseAgeExclude")).toBeUndefined();
  });

  it("takes a git repository or tarball URL from no dependency of a dependency", () => {
    expect(workspaceSetting("blockExoticSubdeps")).toBe("true");
  });
});

describe("installs", () => {
  const workflowFiles = trackedFiles().filter((path) => /^\.github\/.*\.ya?ml$/.test(path));
  const scriptFiles = trackedFiles().filter(
    (path) =>
      /^(?:scripts|cms\/scripts|packages\/[^/]+\/scripts|apps\/[^/]+\/scripts)\/.*\.(?:ts|js|mjs|cjs|sh)$/.test(
        path,
      ) && !path.endsWith(".test.ts"),
  );

  it("are found in the workflows and the scripts", () => {
    expect(workflowFiles).toContain(".github/workflows/ci.yml");
    expect(scriptFiles).toContain("scripts/example/example.ts");
  });

  it("in every workflow follow the lockfile exactly", () => {
    let installs = 0;
    for (const path of workflowFiles) {
      for (const [command] of read(path).matchAll(/\bpnpm (?:install|i)\b.*$/gm)) {
        installs += 1;
        expect(command, path).toMatch(/--frozen-lockfile\b/);
      }
    }
    expect(installs).toBeGreaterThan(0);
  });

  it("never use npm, yarn, npx or pnpm dlx, in a workflow, a script or a package script", () => {
    const FORBIDDEN =
      /\b(?:npm (?:install|i|ci|add|update|exec)|yarn|npx|pnpm (?:dlx|add|update|up))\b(?!\.)/;
    for (const path of [...workflowFiles, ...scriptFiles]) {
      read(path)
        .split("\n")
        .forEach((line, index) => {
          expect(line, `${path}:${String(index + 1)}`).not.toMatch(FORBIDDEN);
        });
    }
    for (const [path, manifest] of manifests()) {
      for (const [name, script] of Object.entries(manifest.scripts ?? {})) {
        expect(script, `${path} ${name}`).not.toMatch(FORBIDDEN);
      }
    }
  });

  // The examples are installed from the packed tarballs into a copy outside the workspace, where no
  // lockfile can hold the tarballs' changing hashes: the one install that resolves, so it is the one
  // held to the workspace's minimum release age.
  it("outside the lockfile are only the example's, outside the workspace, taking nothing younger than the workspace takes", () => {
    expect(installArguments()).toEqual([
      "install",
      "--ignore-workspace",
      "--no-frozen-lockfile",
      `--config.minimum-release-age=${String(MINIMUM_RELEASE_AGE_MINUTES)}`,
    ]);
    const unfrozen = [...workflowFiles, ...scriptFiles].filter((path) =>
      read(path).includes("no-frozen-lockfile"),
    );
    expect(unfrozen).toEqual(["scripts/example/manifest.ts"]);
  });
});
