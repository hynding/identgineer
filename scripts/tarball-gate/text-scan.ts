import type { Problem } from "./problem.ts";

// Not preceded by a character that would make it part of a url or a longer path.
const START = String.raw`(?<![\w.:/@-])`;
const BUILD_MACHINE_PATHS: readonly RegExp[] = [
  new RegExp(String.raw`${START}/home/[\w.-]+/`),
  new RegExp(String.raw`${START}/Users/[\w.-]+/`),
  new RegExp(String.raw`${START}/root/`),
  new RegExp(String.raw`${START}/tmp/`),
  new RegExp(String.raw`${START}/var/folders/`),
  new RegExp(String.raw`${START}/github/workspace`),
  /(?<![\w])[A-Za-z]:\\+Users\\+[\w.-]+/,
];

const SECRETS: readonly { readonly kind: string; readonly pattern: RegExp }[] = [
  { kind: "a private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: "an AWS access key id", pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  {
    kind: "a GitHub token",
    pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_\w{22,}/,
  },
  { kind: "an npm token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { kind: "a Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { kind: "an API key that starts with sk-", pattern: /\bsk-[A-Za-z0-9_-]{32,}/ },
  {
    kind: "a long literal assigned to a name that says secret",
    pattern:
      /\b\w*(?:api[_-]?key|secret|passw(?:or)?d|auth[_-]?token|access[_-]?token)\w*["']?\s*[:=]\s*["'][A-Za-z0-9+/_=-]{32,}["']/i,
  },
];

// A root counts only as a whole path: "/root" is not in "./root.ts" or "/root-cause".
function wholePath(root: string): RegExp {
  return new RegExp(`(?<![\\w.:/@-])${root.replace(/[.+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
}

/** The build machine's own roots are searched for too, whichever machine that was. */
export function scanText(path: string, content: string, buildRoots: readonly string[]): Problem[] {
  const problems: Problem[] = [];
  content.split("\n").forEach((line, index) => {
    const where = `${path}:${String(index + 1)}`;
    for (const pattern of BUILD_MACHINE_PATHS) {
      const found = pattern.exec(line);
      if (found !== null) {
        problems.push({
          rule: "absolute-path",
          message: `${where}: an absolute path of the build machine: ${found[0]}`,
        });
      }
    }
    for (const root of buildRoots) {
      if (root !== "" && root !== "/" && wholePath(root).test(line)) {
        problems.push({
          rule: "absolute-path",
          message: `${where}: an absolute path of the build machine: ${root}`,
        });
      }
    }
    for (const { kind, pattern } of SECRETS) {
      if (pattern.test(line)) {
        problems.push({ rule: "secret", message: `${where}: looks like a secret (${kind})` });
      }
    }
  });
  return problems;
}
