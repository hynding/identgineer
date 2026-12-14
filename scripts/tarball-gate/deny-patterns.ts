import type { Problem } from "./problem.ts";

interface DenyRule {
  readonly kind: string;
  readonly matches: (path: string) => boolean;
}

function hasSegment(path: string, test: (segment: string) => boolean): boolean {
  return path.split("/").some(test);
}

const BASENAME = (path: string): string => path.split("/").at(-1) ?? path;

const DENY_RULES: readonly DenyRule[] = [
  { kind: "a test file", matches: (path) => /\.(test|spec)\.[^/]+$/.test(path) },
  { kind: "a fixtures folder", matches: (path) => hasSegment(path, (s) => s === "__fixtures__") },
  { kind: "a golden-files folder", matches: (path) => hasSegment(path, (s) => s === "__golden__") },
  {
    kind: "a browser test helper folder",
    matches: (path) => hasSegment(path, (s) => s === "browser"),
  },
  { kind: "a dotfile", matches: (path) => hasSegment(path, (s) => s.startsWith(".")) },
  { kind: "a source map", matches: (path) => path.endsWith(".map") },
  {
    kind: "a lockfile",
    matches: (path) =>
      ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "npm-shrinkwrap.json"].includes(
        BASENAME(path),
      ),
  },
  {
    kind: "TypeScript source",
    matches: (path) => /\.(ts|tsx|mts|cts)$/.test(path) && !/\.d\.(ts|mts|cts)$/.test(path),
  },
  { kind: "a tsconfig", matches: (path) => /^tsconfig[^/]*\.json$/.test(BASENAME(path)) },
  {
    kind: "a node_modules folder",
    matches: (path) => hasSegment(path, (s) => s === "node_modules"),
  },
];

/** Files that must never be in a tarball, whatever the allowlist says. */
export function findDeniedFiles(paths: readonly string[]): Problem[] {
  return paths.flatMap((path) =>
    DENY_RULES.filter((rule) => rule.matches(path)).map((rule) => ({
      rule: "deny",
      message: `${path} is ${rule.kind}, which a tarball must not hold`,
    })),
  );
}
