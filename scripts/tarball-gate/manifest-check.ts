import { builtinModules } from "node:module";
import type { Problem } from "./problem.ts";
import { packageOfSpecifier } from "./bare-imports.ts";

export interface PackedManifest {
  name: string;
  version: string;
  description?: string;
  license?: string;
  repository?: unknown;
  type?: string;
  sideEffects?: boolean | string[];
  engines?: Record<string, string>;
  files?: string[];
  main?: string;
  module?: string;
  types?: string;
  exports?: Record<string, unknown>;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

export interface ManifestCheckOptions {
  /** Packed JavaScript and declaration files, by path, with the packages each one imports. */
  readonly importedFrom: ReadonlyMap<string, readonly string[]>;
  /** The packages this repository ships: a dependency on any other `@identgineer/*` is a mistake. */
  readonly workspacePackages: readonly string[];
}

// What npm runs when a package is installed, packed, or published, from a registry or from git.
const LIFECYCLE_SCRIPTS = [
  "preinstall",
  "install",
  "postinstall",
  "prepublish",
  "preprepare",
  "prepare",
  "postprepare",
  "prepack",
  "postpack",
  "prepublishOnly",
  "publish",
  "postpublish",
  "preuninstall",
  "uninstall",
  "postuninstall",
  "dependencies",
];

const REQUIRED_FIELDS = ["description", "license", "repository", "engines", "files", "sideEffects"];
const DEPENDENCY_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"] as const;
const UNPACKED_RANGE = /^(workspace|file|link|portal):/;

/** The file paths an exports value names, with the key path to each. */
export function exportTargets(value: unknown, key: string): { key: string; target: string }[] {
  if (typeof value === "string") return [{ key, target: value }];
  if (Array.isArray(value)) return value.flatMap((entry: unknown) => exportTargets(entry, key));
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap((entry: unknown) => exportTargets(entry, key));
  }
  return [];
}

function globMatches(target: string, files: readonly string[]): boolean {
  const escaped = target.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  const pattern = new RegExp(`^${escaped}$`);
  return files.some((file) => pattern.test(`./${file}`));
}

function targetProblems(key: string, target: string, files: readonly string[]): Problem[] {
  const where = `exports[${JSON.stringify(key)}] points at ${target}`;
  if (!target.startsWith("./") || target.includes("/../")) {
    return [
      { rule: "exports", message: `${where}, which is not a path inside the package ("./...")` },
    ];
  }
  if (/\.(ts|tsx|mts|cts)$/.test(target) && !/\.d\.(ts|mts|cts)$/.test(target)) {
    return [
      {
        rule: "exports",
        message: `${where}, which is TypeScript source: published entries are built files`,
      },
    ];
  }
  if (target.includes("*")) {
    return globMatches(target, files)
      ? []
      : [{ rule: "exports", message: `${where}, which matches no file in the tarball` }];
  }
  return files.includes(target.slice(2))
    ? []
    : [{ rule: "exports", message: `${where}, which is not in the tarball` }];
}

function conditionOrderProblems(key: string, value: unknown): Problem[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  const conditions = Object.keys(value);
  const typesAt = conditions.indexOf("types");
  const firstOther = conditions.findIndex((name) => name !== "types");
  const here: Problem[] =
    typesAt > 0 && firstOther < typesAt
      ? [
          {
            rule: "exports",
            message: `exports[${JSON.stringify(key)}] lists "types" after "${conditions[0] ?? ""}": "types" must come first or a compiler never reads it`,
          },
        ]
      : [];
  return [
    ...here,
    ...Object.values(value).flatMap((entry: unknown) => conditionOrderProblems(key, entry)),
  ];
}

function rootEntry(manifest: PackedManifest): { types?: string; runtime?: string } {
  const root = manifest.exports?.["."];
  if (typeof root === "string") return { runtime: root };
  if (typeof root !== "object" || root === null) return {};
  const conditions = root as Record<string, unknown>;
  const runtime = [conditions.import, conditions.default].find(
    (value): value is string => typeof value === "string",
  );
  const types = conditions.types;
  return {
    ...(typeof types === "string" ? { types } : {}),
    ...(runtime === undefined ? {} : { runtime }),
  };
}

function normalise(path: string): string {
  return path.startsWith("./") ? path : `./${path}`;
}

function consistencyProblems(manifest: PackedManifest): Problem[] {
  const root = rootEntry(manifest);
  const problems: Problem[] = [];
  for (const field of ["main", "module"] as const) {
    const value = manifest[field];
    if (
      value !== undefined &&
      root.runtime !== undefined &&
      normalise(value) !== normalise(root.runtime)
    ) {
      problems.push({
        rule: "exports",
        message: `${field} is ${normalise(value)} but exports["."] resolves to ${normalise(root.runtime)}`,
      });
    }
  }
  if (
    manifest.types !== undefined &&
    root.types !== undefined &&
    normalise(manifest.types) !== normalise(root.types)
  ) {
    problems.push({
      rule: "exports",
      message: `types is ${normalise(manifest.types)} but exports["."] has ${normalise(root.types)}`,
    });
  }
  return problems;
}

function dependencyProblems(
  manifest: PackedManifest,
  workspacePackages: readonly string[],
): Problem[] {
  const problems: Problem[] = [];
  for (const field of [...DEPENDENCY_FIELDS, "devDependencies"] as const) {
    for (const [name, range] of Object.entries(
      (manifest[field as keyof PackedManifest] as Record<string, string> | undefined) ?? {},
    )) {
      if (UNPACKED_RANGE.test(range)) {
        problems.push({
          rule: "dependencies",
          message: `${field}[${JSON.stringify(name)}] is ${JSON.stringify(range)}: pack must turn it into a version range`,
        });
      } else if (name.startsWith("@identgineer/") && !workspacePackages.includes(name)) {
        problems.push({
          rule: "dependencies",
          message: `${field}[${JSON.stringify(name)}] is not a package this repository ships`,
        });
      }
    }
  }
  return problems;
}

function isBuiltin(name: string): boolean {
  return name.startsWith("node:") || builtinModules.includes(name);
}

function importProblems(manifest: PackedManifest, options: ManifestCheckOptions): Problem[] {
  const declared = new Set([
    manifest.name,
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ]);
  return [...options.importedFrom].flatMap(([file, specifiers]) =>
    [...new Set(specifiers.map(packageOfSpecifier))]
      .filter((name) => !declared.has(name) && !isBuiltin(name))
      .map((name) => ({
        rule: "imports",
        message: `${file} imports "${name}", which is not in dependencies or peerDependencies`,
      })),
  );
}

export function checkManifest(
  manifest: PackedManifest,
  files: readonly string[],
  options: ManifestCheckOptions,
): Problem[] {
  const problems: Problem[] = [];
  for (const name of LIFECYCLE_SCRIPTS) {
    const command = manifest.scripts?.[name];
    if (command !== undefined) {
      problems.push({
        rule: "lifecycle-script",
        message: `the manifest has a ${name} script (${JSON.stringify(command)}): a published package must not run code when it is installed or packed`,
      });
    }
  }
  for (const field of REQUIRED_FIELDS) {
    if ((manifest as unknown as Record<string, unknown>)[field] === undefined) {
      problems.push({ rule: "manifest", message: `the manifest has no ${field}` });
    }
  }
  if (manifest.license !== undefined && !files.includes("LICENSE")) {
    problems.push({
      rule: "manifest",
      message: `the manifest names the licence ${manifest.license} but the tarball holds no LICENSE file`,
    });
  }
  if (manifest.exports === undefined) {
    problems.push({ rule: "exports", message: "the manifest has no exports map" });
  } else {
    for (const [key, value] of Object.entries(manifest.exports)) {
      problems.push(...conditionOrderProblems(key, value));
      for (const { target } of exportTargets(value, key)) {
        problems.push(...targetProblems(key, target, files));
      }
    }
    problems.push(...consistencyProblems(manifest));
  }
  problems.push(...dependencyProblems(manifest, options.workspacePackages));
  problems.push(...importProblems(manifest, options));
  return problems;
}
