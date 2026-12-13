import { compareWithAllowlist, type Allowlist } from "./allowlist.ts";
import { bareImports } from "./bare-imports.ts";
import { findDeniedFiles } from "./deny-patterns.ts";
import { checkManifest, type PackedManifest } from "./manifest-check.ts";
import type { PackedFile, Problem } from "./problem.ts";
import { relativeLinkProblems } from "./readme-links.ts";
import { scanText } from "./text-scan.ts";

export interface TarballContents {
  packageName: string;
  /** The manifest inside the tarball, which is what a user installs, not the one in the repository. */
  manifest: PackedManifest;
  packedBytes: number;
  files: PackedFile[];
  /** The text files, by path: every file whose content can be read as text. */
  texts: Map<string, string>;
}

export interface GateOptions {
  readonly buildRoots: readonly string[];
  readonly workspacePackages: readonly string[];
}

const RUNTIME_MODULE = /\.(js|mjs|cjs)$|\.d\.(ts|mts|cts)$/;

export function checkTarball(
  contents: TarballContents,
  allowlist: Allowlist,
  options: GateOptions,
): Problem[] {
  const paths = contents.files.map((file) => file.path);
  const importedFrom = new Map(
    [...contents.texts]
      .filter(([path]) => RUNTIME_MODULE.test(path))
      .map(([path, text]) => [path, bareImports(text)] as const)
      .filter(([, specifiers]) => specifiers.length > 0),
  );
  return [
    ...findDeniedFiles(paths),
    ...compareWithAllowlist(contents.files, contents.packedBytes, allowlist),
    ...[...contents.texts].flatMap(([path, text]) => scanText(path, text, options.buildRoots)),
    ...[...contents.texts]
      .filter(([path]) => path.endsWith(".md"))
      .flatMap(([path, text]) => relativeLinkProblems(path, text, paths)),
    ...checkManifest(contents.manifest, paths, {
      importedFrom,
      workspacePackages: options.workspacePackages,
    }),
  ];
}
