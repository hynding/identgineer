import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { KEEP_RELEASES, PLACEHOLDERS, SHARED_PATHS } from "../scripts/deploy/settings.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string): string =>
  existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), "utf8") : "";
const PAGE = read("docs/DEPLOY.md");
const WORKFLOW = read(".github/workflows/deploy.yml");

/** The text of a section, from its `## ` heading to the next one. */
function section(heading: string): string {
  const start = PAGE.indexOf(`\n## ${heading}\n`);
  if (start === -1) return "";
  const rest = PAGE.slice(start + heading.length + 5);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

// The runbook is how the maintainer goes live and what they reach for when a deploy fails, so it is
// held to what the workflow and the script say.
describe("docs/DEPLOY.md", () => {
  it("has its sections", () => {
    for (const heading of [
      "How a deploy works",
      "Placeholders",
      "Going live",
      "Runbook",
      "Previews",
      "Without SSH: the manual SFTP fallback",
      "What is not automated",
    ]) {
      expect(section(heading), heading).not.toBe("");
    }
  });

  it("lists every placeholder with its value", () => {
    const placeholders = section("Placeholders");
    for (const [name, value] of Object.entries(PLACEHOLDERS)) {
      expect(placeholders, name).toContain(`\`${name}\``);
      expect(placeholders, name).toContain(`\`${value}\``);
    }
    expect(placeholders).toContain("`scripts/deploy/settings.ts`");
  });

  it("names, in going live, every variable and secret the workflow reads, exactly", () => {
    const names = new Set(
      [...WORKFLOW.matchAll(/\b(?:vars|secrets)\.([A-Z_]+)/g)].map((match) => match[1] ?? ""),
    );
    expect(names.size).toBeGreaterThanOrEqual(8);
    const live = section("Going live");
    for (const name of names) expect(live, name).toContain(`\`${name}\``);
  });

  it("gives each step of going live in order", () => {
    const live = section("Going live");
    const steps = [
      "Choose the host and the layout",
      "Create the deploy user and its key",
      "Install the gate and restrict the key",
      "Record the host's key",
      "Prepare the backend's shared settings",
      "Point the web server at the releases",
      "Create the GitHub environments",
      "Add the variables and the secret",
      "A first dry run",
      "A first real run",
    ];
    const at = steps.map((step, index) => live.indexOf(`### ${String(index + 1)}. ${step}\n`));
    for (const [index, position] of at.entries())
      expect(position, steps[index]).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("restricts the key on the server to the gate, from known addresses, with nothing else allowed", () => {
    const live = section("Going live");
    expect(live).toMatch(/restrict,from="[^"]+",command="\/bin\/sh [^"]*deploy-gate\.sh [^"]+"/);
    expect(live).toContain("scripts/deploy/remote/deploy-gate.sh");
    expect(live).toContain("rrsync");
  });

  it("records the host's key once, checked by its fingerprint, and never learns it during a deploy", () => {
    const step = section("Going live");
    expect(step).toContain("ssh-keygen -lf");
    expect(step).toContain("StrictHostKeyChecking=yes");
    expect(PAGE).toMatch(/never runs `ssh-keyscan`/);
  });

  it("requires reviewers for production and keeps production to main", () => {
    const live = section("Going live");
    expect(live).toMatch(/`production`[^\n]*\n?[^\n]*required reviewers/);
    expect(live).toMatch(/only the `main` branch/);
  });

  it("says what a rollback does and does not undo, and how to restore the database", () => {
    const runbook = section("Runbook");
    for (const heading of [
      "### Deploy",
      "### Rollback",
      "### A failed health check",
      "### A failed migration",
      "### Restoring the database",
      "### When a rollback fails",
    ]) {
      expect(runbook, heading).toContain(`${heading}\n`);
    }
    expect(runbook).toMatch(/does not undo a migration/);
    expect(runbook).toContain("storage/app/backups/database-<release id>");
  });

  it("names the shared paths and how many releases are kept", () => {
    for (const path of SHARED_PATHS) expect(PAGE, path).toContain(`\`${path}\``);
    expect(PAGE).toContain(`the ${String(KEEP_RELEASES)} newest`);
  });

  it("links the guides it depends on, and they link back", () => {
    expect(PAGE).toContain("(./GOING-LIVE.md)");
    expect(PAGE).toContain("(./PUBLISHING.md)");
    expect(read("docs/GOING-LIVE.md")).toContain("(./DEPLOY.md)");
    expect(read("docs/PUBLISHING.md")).toContain("(./DEPLOY.md)");
    expect(read("README.md")).toContain("(docs/DEPLOY.md)");
  });
});

describe("the deploy's local plan", () => {
  it("is a root script that prints a dry run of every step", () => {
    const manifest = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(manifest.scripts["deploy:plan"]).toBe("node scripts/deploy/run.ts plan");
    expect(PAGE).toContain("pnpm deploy:plan");
  });
});
