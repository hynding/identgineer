// The typed lint keeps, for the whole run, the program and type checker of every TypeScript
// project it has opened a file of: typescript-eslint's project service never closes them. Over the
// whole workspace that is a dozen programs at once, most of which hold the components' sources
// again, and the run needs about 5.5 GB. Linting each project's folder in a process of its own
// keeps one project open at a time, and the root process lints what no folder holds.

/** The name of the group of files no project folder holds. */
export const ROOT_GROUP = "(root)";

/** The files one lint process reads: its patterns, less its ignore patterns. */
export interface LintGroup {
  readonly name: string;
  readonly patterns: readonly string[];
  readonly ignorePatterns: readonly string[];
}

/** What one lint process measured of itself. */
export interface LintPeak {
  readonly group: string;
  readonly files: number;
  readonly peakMiB: number;
  readonly seconds: number;
}

/** The peak past which the lint warns: Node's default heap on CI's runners is about 4 GiB. */
export const PEAK_WARNING_MIB = 3072;

const PROJECT_FILE = "tsconfig.json";

function folderOf(path: string): string | undefined {
  if (path === PROJECT_FILE) return undefined;
  const suffix = `/${PROJECT_FILE}`;
  return path.endsWith(suffix) ? path.slice(0, -suffix.length) : undefined;
}

function isInside(folder: string, outer: string): boolean {
  return folder !== outer && folder.startsWith(`${outer}/`);
}

/**
 * One group for each folder that holds a `tsconfig.json` (the projects the project service opens),
 * less the folders of projects inside it, and one for the rest of the workspace. Paths are relative
 * to the root, with forward slashes, as `git ls-files` gives them.
 */
export function lintGroups(paths: readonly string[]): LintGroup[] {
  const folders = paths
    .map(folderOf)
    .filter((folder) => folder !== undefined)
    .sort();
  const inner = (outer: string): string[] =>
    folders.filter((folder) => isInside(folder, outer)).map((folder) => `${folder}/`);
  const topLevel = folders.filter((folder) => !folders.some((outer) => isInside(folder, outer)));
  return [
    ...folders.map((folder) => ({
      name: folder,
      patterns: [folder],
      ignorePatterns: inner(folder),
    })),
    { name: ROOT_GROUP, patterns: ["."], ignorePatterns: topLevel.map((folder) => `${folder}/`) },
  ];
}

export function describePeak(peak: LintPeak): string {
  return `lint ${peak.group}: ${String(peak.files)} files, peak ${peak.peakMiB.toFixed(0)} MiB, ${peak.seconds.toFixed(1)} s`;
}

export function peakWarning(peak: LintPeak, limitMiB: number): string | undefined {
  if (peak.peakMiB <= limitMiB) return undefined;
  return `lint ${peak.group} peaked at ${peak.peakMiB.toFixed(0)} MiB, past the ${String(limitMiB)} MiB mark: Node's default heap is about 4 GiB`;
}
