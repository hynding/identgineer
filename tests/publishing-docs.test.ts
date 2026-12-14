import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NPM_ENVIRONMENT } from "../scripts/release/publish.ts";
import { RELEASE_SETTINGS } from "../scripts/release/settings.ts";
import { SHIPPED_PACKAGE_DIRECTORIES } from "../scripts/tarball-gate/packages.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PATH = join(ROOT, "docs/PUBLISHING.md");
const PAGE = existsSync(PATH) ? readFileSync(PATH, "utf8") : "";
const RELEASE = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");

/** The text of a section, from its heading to the next heading of the same or a higher level. */
function section(heading: string): string {
  const start = PAGE.indexOf(`\n## ${heading}\n`);
  if (start === -1) return "";
  const rest = PAGE.slice(start + heading.length + 5);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

// The page is how the maintainer goes live, so it is held to what the code says.
describe("docs/PUBLISHING.md", () => {
  it("says how a release works and how to go live", () => {
    expect(section("How a release works")).not.toBe("");
    expect(section("Going live")).not.toBe("");
  });

  it("lists every placeholder, with its value and the file it lives in", () => {
    const placeholders = section("Placeholders");
    expect(placeholders).toContain(`\`${RELEASE_SETTINGS.scope}\``);
    expect(placeholders).toContain(`\`${RELEASE_SETTINGS.registry}\``);
    expect(placeholders).toContain("`scripts/release/settings.ts`");
    expect(placeholders).toContain("`private: true`");
    expect(placeholders).toMatch(/`release` environment/);
    for (const name of RELEASE_SETTINGS.placeholders) {
      expect(placeholders, name).toContain(`\`${name}\``);
    }
  });

  it("names the workflow file, the environment and the Node the publish job uses, as release.yml does", () => {
    const live = section("Going live");
    expect(live).toContain("`release.yml`");
    expect(live).toContain("`release`");
    const node = /node-version: (\S+)/.exec(RELEASE)?.[1] ?? "missing";
    expect(PAGE).toContain(`Node ${node}`);
  });

  it("gives each step of going live in order", () => {
    const live = section("Going live");
    const steps = [
      "Choose the scope and the registry",
      "Rename",
      "Remove `private`",
      "Protect `main` and the release tags",
      "Create the `release` environment",
      "First publish, by hand",
      "Prepare the next version",
      "Trusted publishing",
      "Publish from the workflow",
      "Check a provenance attestation and an SBOM",
    ].map((step) => live.indexOf(`. ${step}\n`));
    expect(
      steps.every((index) => index >= 0),
      String(steps),
    ).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  // npm will not publish a version twice, so the workflow's first publish has to be a version the
  // hand publish did not take: a changeset that bumps every shipped package, merged after the
  // trusted publishers exist and close enough to them for npm's two days.
  it("bumps every shipped package between the hand publish and the workflow's, within npm's two days", () => {
    const live = section("Going live");
    const changeset = /```md\n---\n((?:.*\n)*?)---\n/.exec(live)?.[1] ?? "";
    expect(changeset.split("\n").filter(Boolean).sort()).toEqual(
      SHIPPED_PACKAGE_DIRECTORIES.map(
        (name) => `"${RELEASE_SETTINGS.scope}/${name}": patch`,
      ).sort(),
    );
    expect(live).toContain(
      "A newly created trusted publisher configuration must complete its first successful publish within 2 days.",
    );
    const trusted = live.indexOf(". Trusted publishing\n");
    const merge = live.indexOf("merge the version pull request", trusted);
    expect(merge).toBeGreaterThan(trusted);
    expect(live).not.toMatch(/reserved/);
  });

  it("protects main and the release tags before the environment that trusts them", () => {
    const live = section("Going live");
    const protect = live.indexOf(". Protect `main` and the release tags\n");
    const environment = live.indexOf(". Create the `release` environment\n");
    const step = live.slice(protect, environment);
    expect(step).toMatch(/\*\*branch ruleset\*\*[^]*require a pull request[^]*block force pushes/);
    expect(step).toMatch(/\*\*tag ruleset\*\* for `release-\*`/);
    expect(RELEASE).toMatch(/release create|github-release/);
  });

  it("tells the maintainer to sign out and revoke the token of the hand publish once trusted publishing works", () => {
    const live = section("Going live");
    const trusted = live.indexOf(". Trusted publishing\n");
    expect(live.indexOf("`npm logout`", trusted)).toBeGreaterThan(trusted);
    expect(live.slice(trusted)).toMatch(/revoke/i);
  });

  it("says npm gets only the environment the release allows, so no npm variable reaches it", () => {
    const works = section("How a release works");
    for (const name of NPM_ENVIRONMENT) expect(works, name).toContain(`\`${name}\``);
    expect(works).toMatch(/`npm_config_globalconfig`/);
  });

  it("says the GitHub release refuses an existing tag and checks the tag it made", () => {
    const works = section("How a release works");
    expect(works).toMatch(/already\s+exists[^]*nothing\s+is\s+created/);
    expect(works).toMatch(
      /after\s+creating\s+the\s+release[^]*points\s+at\s+the\s+commit\s+the\s+run\s+built/,
    );
    expect(section("Going live")).toMatch(/a\s+second\s+look/);
  });

  it("says how to recover from a publish that stopped part way", () => {
    expect(PAGE).toMatch(/### If a publish stops part way\n/);
    expect(PAGE).toContain("is already on the registry with this tarball's integrity: skipped");
  });

  it("names only files that exist and pnpm scripts the workspace has", () => {
    const scripts = Object.keys(
      (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: object }).scripts,
    );
    const paths = [
      ...PAGE.matchAll(
        /`((?:scripts|tests|docs|\.github|\.changeset)\/[\w./-]+|\.pnpmfile\.cjs|pnpm-lock\.yaml)`/g,
      ),
    ].map((match) => match[1] ?? "");
    expect(paths.length).toBeGreaterThan(10);
    for (const path of paths) expect(existsSync(join(ROOT, path)), path).toBe(true);
    const commands = [...PAGE.matchAll(/`pnpm ([a-z][\w:-]*)/g)].map((match) => match[1] ?? "");
    expect(commands.length).toBeGreaterThan(3);
    for (const command of commands) {
      expect(["install", ...scripts], command).toContain(command);
    }
  });

  it("says editing the pack hook needs pnpm install, for the lockfile's pnpmfileChecksum", () => {
    expect(PAGE).toMatch(/`\.pnpmfile\.cjs`[^]*`pnpmfileChecksum`[^]*`pnpm install`/);
  });

  it("is linked from the packages page", () => {
    expect(readFileSync(join(ROOT, "docs/PACKAGES.md"), "utf8")).toContain("PUBLISHING.md");
  });
});
