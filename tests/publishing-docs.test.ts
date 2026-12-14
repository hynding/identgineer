import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RELEASE_SETTINGS } from "../scripts/release/settings.ts";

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
      "Create the `release` environment",
      "First publish",
      "Trusted publishing",
      "Publish from the workflow",
      "Check a provenance attestation and an SBOM",
    ].map((step) => live.indexOf(step));
    expect(
      steps.every((index) => index >= 0),
      String(steps),
    ).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it("is linked from the packages page", () => {
    expect(readFileSync(join(ROOT, "docs/PACKAGES.md"), "utf8")).toContain("PUBLISHING.md");
  });
});
