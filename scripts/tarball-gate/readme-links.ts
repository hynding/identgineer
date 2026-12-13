import { posix } from "node:path";
import type { Problem } from "./problem.ts";

// Where a link target is written in markdown: inline links and images, reference definitions, and
// the attributes of the html a README may hold.
const LINK_FORMS: readonly RegExp[] = [
  /\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g,
  /^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/gm,
  /\b(?:href|src)\s*=\s*["']([^"']+)["']/g,
];

// An example in a code block or span is shown, not followed.
const CODE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$|`[^`\n]+`/gm;

const NOT_A_FILE = /^([a-z][a-z0-9+.-]*:|\/|#)/i;

/**
 * A packed README is read on a registry page, not in the repository, so a relative link must name a
 * file the tarball holds: one that leaves the package, or names a file left out, leads nowhere.
 */
export function relativeLinkProblems(
  path: string,
  text: string,
  packedPaths: readonly string[],
): Problem[] {
  const present = new Set(packedPaths);
  const prose = text.replace(CODE, "");
  const problems: Problem[] = [];
  for (const form of LINK_FORMS) {
    for (const match of prose.matchAll(form)) {
      const target = match[1];
      if (target === undefined || NOT_A_FILE.test(target)) continue;
      const file = posix.normalize(posix.join(posix.dirname(path), target.split(/[#?]/)[0] ?? ""));
      if (file === ".." || file.startsWith("../")) {
        problems.push({
          rule: "readme-links",
          message: `${path} links to ${target}, which is outside the package: link the repository's url instead`,
        });
      } else if (!present.has(file)) {
        problems.push({
          rule: "readme-links",
          message: `${path} links to ${target}, which the tarball does not hold`,
        });
      }
    }
  }
  return problems;
}
