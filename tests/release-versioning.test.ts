import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import {
  packageDirectory,
  packageName,
  SHIPPED_PACKAGE_DIRECTORIES,
  type ShippedPackageDirectory,
} from "../scripts/tarball-gate/packages.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const COMPONENTS = "@identgineer/components";
const TIMEOUT = 60_000;

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

interface ChangesetsConfig {
  fixed?: string[][];
  linked?: string[][];
  ignore?: string[];
  access?: string;
  baseBranch?: string;
  commit?: unknown;
  privatePackages?: { version?: boolean; tag?: boolean } | boolean;
  updateInternalDependencies?: string;
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const manifestOf = (directory: ShippedPackageDirectory): Manifest =>
  readJson(join(packageDirectory(directory), "package.json")) as Manifest;
const unscoped = (name: string): string => name.slice(name.indexOf("/") + 1);
const CONFIG_PATH = join(ROOT, ".changeset/config.json");
const config = (): ChangesetsConfig =>
  existsSync(CONFIG_PATH) ? (readJson(CONFIG_PATH) as ChangesetsConfig) : {};

const SHIPPED = SHIPPED_PACKAGE_DIRECTORIES.map(packageName);
/** The wrappers: every shipped package that depends on the components, whatever it is called. */
const WRAPPERS = SHIPPED_PACKAGE_DIRECTORIES.filter(
  (directory) => manifestOf(directory).dependencies?.[COMPONENTS] !== undefined,
).map(packageName);
const VERSIONED_TOGETHER = [COMPONENTS, ...WRAPPERS].sort();

function workspacePackageNames(): string[] {
  return ["packages", "apps"].flatMap((parent) =>
    readdirSync(join(ROOT, parent), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() && existsSync(join(ROOT, parent, entry.name, "package.json")),
      )
      .map((entry) => (readJson(join(ROOT, parent, entry.name, "package.json")) as Manifest).name),
  );
}

// The rule: the components and their wrappers are one release with one version, because a wrapper is
// generated from the components' declarations and depends on exactly the version it was generated
// from. Every other package has a version of its own.
describe("versioning with changesets", () => {
  it("finds the wrappers in the workspace, so a new wrapper is covered without naming it here", () => {
    expect(WRAPPERS).toEqual(expect.arrayContaining(["@identgineer/react", "@identgineer/vue"]));
  });

  it("versions the components and every wrapper together, and nothing else", () => {
    const fixed = config().fixed ?? [];
    expect(fixed).toHaveLength(1);
    expect([...(fixed[0] ?? [])].sort()).toEqual(VERSIONED_TOGETHER);
    expect(config().linked ?? []).toEqual([]);
  });

  it("versions the private packages without tagging them, and ignores every workspace package that does not ship", () => {
    expect(config().privatePackages).toEqual({ version: true, tag: false });
    const notShipped = workspacePackageNames().filter((name) => !SHIPPED.includes(name));
    expect(notShipped.length).toBeGreaterThan(0);
    expect([...(config().ignore ?? [])].sort()).toEqual(notShipped.sort());
  });

  it("publishes scoped packages publicly, from main, and commits nothing itself", () => {
    expect(config().access).toBe("public");
    expect(config().baseBranch).toBe("main");
    expect(config().commit).toBe(false);
    expect(config().updateInternalDependencies).toBe("patch");
  });

  it("is run as `pnpm changeset`", () => {
    const root = readJson(join(ROOT, "package.json")) as Manifest;
    expect(root.scripts?.changeset).toBe("changeset");
  });
});

// How a dependency on another package of this repository is written. Inside the group that is
// versioned together the range is exact (`workspace:*` packs as `1.2.3`); across groups it is a caret
// (`workspace:^` packs as `^1.2.3`), so a project can share one copy of a lower package.
describe.each(SHIPPED_PACKAGE_DIRECTORIES)("the internal dependencies of %s", (directory) => {
  const manifest = manifestOf(directory);
  const internal = Object.entries({
    ...manifest.dependencies,
    ...manifest.optionalDependencies,
    ...manifest.peerDependencies,
  }).filter(([name]) => name.startsWith("@identgineer/"));

  it("are shipped packages, written exact within the versioned-together group and caret across it", () => {
    for (const [name, range] of internal) {
      expect(SHIPPED, name).toContain(name);
      const together =
        VERSIONED_TOGETHER.includes(manifest.name) && VERSIONED_TOGETHER.includes(name);
      expect(range, `${manifest.name} -> ${name}`).toBe(together ? "workspace:*" : "workspace:^");
    }
  });
});

const scratch: string[] = [];
afterAll(() => {
  for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
});

function temporary(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  scratch.push(directory);
  return directory;
}

/** A copy of the workspace's manifests and changesets configuration, where `changeset version` runs. */
function workspaceCopy(changesets: Record<string, string>): string {
  const copy = temporary("identgineer-changesets-");
  for (const file of ["package.json", "pnpm-workspace.yaml"]) {
    cpSync(join(ROOT, file), join(copy, file));
  }
  cpSync(CONFIG_PATH, join(copy, ".changeset/config.json"));
  for (const parent of ["packages", "apps"]) {
    for (const entry of readdirSync(join(ROOT, parent), { withFileTypes: true })) {
      const manifest = join(ROOT, parent, entry.name, "package.json");
      if (!entry.isDirectory() || !existsSync(manifest)) continue;
      mkdirSync(join(copy, parent, entry.name), { recursive: true });
      cpSync(manifest, join(copy, parent, entry.name, "package.json"));
    }
  }
  for (const [file, body] of Object.entries(changesets)) {
    writeFileSync(join(copy, ".changeset", file), body);
  }
  const run = spawnSync(join(ROOT, "node_modules/.bin/changeset"), ["version"], {
    cwd: copy,
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`changeset version failed:\n${run.stderr}${run.stdout}`);
  return copy;
}

const versionIn = (copy: string, name: string): string =>
  (readJson(join(copy, "packages", unscoped(name), "package.json")) as Manifest).version;

describe("pnpm changeset version, run on a copy of the workspace", () => {
  it(
    "moves every wrapper to the components' new version, with a changelog each, and leaves the rest alone",
    () => {
      const copy = workspaceCopy({
        "components-minor.md": `---\n"${COMPONENTS}": minor\n---\n\nA new element.\n`,
      });
      const released = versionIn(copy, COMPONENTS);
      expect(released).not.toBe(manifestOf("components").version);
      for (const name of VERSIONED_TOGETHER) {
        expect(versionIn(copy, name), name).toBe(released);
        const changelog = join(copy, "packages", unscoped(name), "CHANGELOG.md");
        expect(readFileSync(changelog, "utf8"), name).toContain(`## ${released}`);
      }
      for (const directory of SHIPPED_PACKAGE_DIRECTORIES) {
        if (VERSIONED_TOGETHER.includes(packageName(directory))) continue;
        expect(versionIn(copy, packageName(directory)), directory).toBe(
          manifestOf(directory).version,
        );
      }
    },
    TIMEOUT,
  );

  it(
    "releases the components and the other wrappers when only one wrapper changes",
    () => {
      const [wrapper] = WRAPPERS;
      if (wrapper === undefined) throw new Error("no wrapper found");
      const copy = workspaceCopy({
        "wrapper-patch.md": `---\n"${wrapper}": patch\n---\n\nA fix.\n`,
      });
      const released = versionIn(copy, wrapper);
      expect(released).not.toBe(manifestOf("components").version);
      for (const name of VERSIONED_TOGETHER) expect(versionIn(copy, name), name).toBe(released);
    },
    TIMEOUT,
  );
});

/** The packed package.json of a package, read from the tar stream. */
function packedManifest(directory: ShippedPackageDirectory): Manifest {
  const destination = temporary("identgineer-ranges-");
  const run = spawnSync("pnpm", ["pack", "--pack-destination", destination], {
    cwd: packageDirectory(directory),
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`pnpm pack failed in ${directory}:\n${run.stderr}`);
  const [tarball] = readdirSync(destination);
  const tar = gunzipSync(readFileSync(join(destination, tarball ?? "")));
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = tar.toString("utf8", offset, offset + 100).replace(/\0.*$/s, "");
    const size = Number.parseInt(tar.toString("utf8", offset + 124, offset + 136).trim(), 8);
    if (name === "") break;
    if (name === "package/package.json") {
      return JSON.parse(tar.toString("utf8", offset + 512, offset + 512 + size)) as Manifest;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`no package.json in the tarball of ${directory}`);
}

describe.each(SHIPPED_PACKAGE_DIRECTORIES)("the packed ranges of %s", (directory) => {
  it(
    "name the version of each internal dependency, exact or with a caret by the rule above",
    () => {
      const source = manifestOf(directory);
      const packed = packedManifest(directory);
      for (const [name, range] of Object.entries(source.dependencies ?? {})) {
        if (!range.startsWith("workspace:")) continue;
        const version = manifestOf(unscoped(name) as ShippedPackageDirectory).version;
        expect(packed.dependencies?.[name], name).toBe(
          range === "workspace:*" ? version : `^${version}`,
        );
      }
    },
    TIMEOUT,
  );
});
