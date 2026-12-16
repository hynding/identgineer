import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MINIMUM_RELEASE_AGE_MINUTES } from "../scripts/example/manifest.ts";

// Dependabot keeps every manifest that is installed anywhere up to date: the workspace (through the
// root's lockfile), each example (installed from its own package.json), and the actions of every
// workflow and local action. Its version updates wait at least as long as pnpm's minimum release
// age, so an update it proposes can be installed.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CONFIG = readFileSync(join(ROOT, ".github/dependabot.yml"), "utf8");
const MINUTES_PER_DAY = 1440;

interface Update {
  ecosystem: string;
  text: string;
  directories: string[];
}

/** Each entry of `updates`, with the directories it names, from `directory` or `directories`. */
function updates(): Update[] {
  return CONFIG.split(/^ {2}- package-ecosystem: /m)
    .slice(1)
    .map((text) => {
      const single = /^ {4}directory: (\S+)$/m.exec(text)?.[1];
      const list = /^ {4}directories:\n((?: {6}- .*\n)+)/m.exec(text)?.[1] ?? "";
      const listed = [...list.matchAll(/^ {6}- "?([^"\n]+)"?$/gm)].map((m) => m[1] ?? "");
      return {
        ecosystem: text.split("\n")[0]?.trim() ?? "",
        text,
        directories: single === undefined ? listed : [single],
      };
    });
}

const tracked = (): string[] => {
  const run = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout.split("\0").filter(Boolean);
};

/** A directory Dependabot names, as a pattern over repository paths ("*" is one directory level). */
const covers = (directory: string, manifestDirectory: string): boolean => {
  const pattern = directory.replace(/^\//, "").replace(/\/$/, "");
  const parts = pattern === "" ? [] : pattern.split("/");
  const actual = manifestDirectory === "" ? [] : manifestDirectory.split("/");
  return (
    parts.length === actual.length && parts.every((part, i) => part === "*" || part === actual[i])
  );
};

describe(".github/dependabot.yml", () => {
  const all = updates();
  const npm = all.filter((update) => update.ecosystem === "npm");
  const actions = all.filter((update) => update.ecosystem === "github-actions");

  it("has the workspace, the examples and the actions, and nothing else", () => {
    expect(all.map(({ ecosystem, directories }) => [ecosystem, directories])).toEqual([
      ["npm", ["/"]],
      ["npm", ["/examples/*"]],
      ["github-actions", ["/", "/.github/actions/*"]],
    ]);
  });

  it("covers every manifest the repository tracks: the workspace's by the root lockfile, each example's by its directory", () => {
    const manifests = tracked().filter((path) => /(?:^|\/)package\.json$/.test(path));
    expect(manifests.length).toBeGreaterThan(3);
    for (const path of manifests) {
      const directory = path.replace(/\/?package\.json$/, "");
      const inWorkspace = directory === "" || /^(?:packages|apps)\/[^/]+$/.test(directory);
      const covered = inWorkspace
        ? npm.some((update) => update.directories.includes("/"))
        : npm.some((update) => update.directories.some((d) => covers(d, directory)));
      expect(covered, path).toBe(true);
    }
  });

  it("tracks no manifest of another ecosystem Dependabot would have to watch: the CMS's are generated, not committed", () => {
    expect(
      tracked().filter((path) =>
        /(?:^|\/)(?:composer\.json|composer\.lock|requirements[\w-]*\.txt|Gemfile|go\.mod|Cargo\.toml|Dockerfile|docker-compose\.ya?ml)$/.test(
          path,
        ),
      ),
    ).toEqual([]);
  });

  it("watches the actions of every workflow and every local action", () => {
    const localActions = tracked()
      .filter((path) => /^\.github\/actions\/[^/]+\/action\.yml$/.test(path))
      .map((path) => path.replace(/\/action\.yml$/, ""));
    expect(localActions.length).toBeGreaterThan(0);
    for (const directory of localActions) {
      expect(
        actions.some((update) => update.directories.some((d) => covers(d, directory))),
        directory,
      ).toBe(true);
    }
  });

  it.each(all.map((update, index) => [index, update] as const))(
    "entry %i opens no pull request for a routine version update, only for a security update",
    (_index, { text }) => {
      expect(text).toMatch(/^ {4}open-pull-requests-limit: 0$/m);
    },
  );

  it.each(all.map((update, index) => [index, update] as const))(
    "entry %i is weekly, grouped, and waits out pnpm's minimum release age",
    (_index, { text }) => {
      expect(text).toMatch(/^ {4}schedule:\n {6}interval: weekly$/m);
      expect(text).toMatch(/^ {4}groups:\n {6}[\w-]+:\n/m);
      const days = Number(/^ {4}cooldown:\n {6}default-days: (\d+)$/m.exec(text)?.[1] ?? "0");
      expect(days).toBeGreaterThanOrEqual(Math.ceil(MINIMUM_RELEASE_AGE_MINUTES / MINUTES_PER_DAY));
    },
  );

  it("asks no registry for the examples' own packages, which only the packed tarballs hold", () => {
    expect(npm[1]?.text).toMatch(/^ {4}ignore:\n {6}- dependency-name: "@identgineer\/\*"$/m);
  });
});
