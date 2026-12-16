import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BACKEND_HEALTH_ATTEMPTS,
  HEALTH,
  KEEP_RELEASES,
  PLACEHOLDERS,
  SHARED_PATHS,
} from "../scripts/deploy/settings.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string): string =>
  existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), "utf8") : "";
const PAGE = read("docs/DEPLOY.md");
const WORKFLOW = read(".github/workflows/deploy.yml");
const GATE = read("scripts/deploy/remote/deploy-gate.sh");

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
      "What the deploy key can do",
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

  it("restricts the key on the server to the gate, from known addresses where it can, with nothing else allowed", () => {
    const live = section("Going live");
    const gate = String.raw`command="/bin/sh <root>/deploy-gate\.sh <root> php=<php> rrsync=<rrsync>"`;
    expect(live).toMatch(new RegExp(String.raw`^restrict,from="[^"]+",${gate} ssh-ed25519 `, "m"));
    expect(live).toMatch(new RegExp(String.raw`^restrict,${gate} ssh-ed25519 `, "m"));
    expect(live).toContain("scripts/deploy/remote/deploy-gate.sh");
    expect(live).toContain("rrsync");
  });

  it("says plainly that the key runs code as the hosting account, what the gate still stops, and what to do about it", () => {
    const key = section("What the deploy key can do");
    expect(key).toMatch(/runs code as the hosting account/);
    for (const reach of ["`.env`", "database", "backups", "`authorized_keys`"]) {
      expect(key, reach).toContain(reach);
    }
    for (const stopped of ["shell", "pty", "forwarding", "download", "`releases/`"]) {
      expect(key, stopped).toContain(stopped);
    }
    for (const advice of ["`from=`", "`~/.ssh`", "rotate", "log", "required reviewers"]) {
      expect(key, advice).toContain(advice);
    }
    // Nothing claims a confinement the gate does not give.
    for (const text of [PAGE, GATE]) {
      expect(text).not.toMatch(/nothing (?:on the account )?but deploy/);
      expect(text).not.toMatch(/alone confines/);
    }
    expect(GATE).toContain('"What the deploy key can do"');
  });

  it("asks for the account PHP runs as, so the shared storage stays writable", () => {
    expect(section("Going live")).toMatch(/the account PHP runs as/);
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
      "### The first release fails",
      "### When switching back fails",
      "### Deploying both, when the site fails",
      "### A run stopped part way",
      "### A failed migration",
      "### Restoring the database",
      "### When a rollback fails",
    ]) {
      expect(runbook, heading).toContain(`${heading}\n`);
    }
    expect(runbook).toMatch(/does not undo a migration/);
    expect(runbook).toContain("storage/app/backups/database-<release id>");
    for (const message of [
      "FIRST RELEASE FAILED",
      "REVERT FAILED",
      "ROLLBACK FAILED",
      "MAINTENANCE MODE IS STILL ON",
    ]) {
      expect(runbook, message).toContain(message);
    }
  });

  it("says how the health check knows which release answered, and why it waits", () => {
    for (const text of [
      "`release-id.txt`",
      "`Identgineer-Release`",
      "realpath cache",
      "OPcache",
      "`opcache_reset()`",
    ]) {
      expect(PAGE, text).toContain(text);
    }
    expect(PAGE).not.toMatch(/otherwise it settles by itself/);
  });

  it("says what a backend build ships, and how to compare staging's with production's", () => {
    const page = section("How a deploy works");
    expect(page).toMatch(/Packagist/);
    expect(page).toMatch(/composer\.lock/);
  });

  it("says how runs wait for each other, and which one GitHub cancels", () => {
    expect(section("Runbook")).toMatch(/cancels the older/);
  });

  it("says a redeploy or a rollback of the backend ends maintenance mode, whatever left it on", () => {
    const runbook = section("Runbook");
    expect(runbook).toContain(
      "Every backend deploy that gets as far as its migrations check ends maintenance mode",
    );
    expect(runbook).toContain("A rollback of the backend ends maintenance mode too");
  });

  it("says what the release markers reveal, and how long a cache in front makes the checks wait", () => {
    // Each answer waits up to its timeout, then the delay before the next: the site checks its page
    // and then its release-id.txt, the backend its health route.
    const longest = (attempts: number): number =>
      (attempts * HEALTH.timeoutMs + (attempts - 1) * HEALTH.delayMs) / 1000;
    const markers = PAGE.slice(PAGE.indexOf("\n### What the health check reads\n"));
    expect(markers).toMatch(/release-id\.txt.*Identgineer-Release.*public/s);
    expect(markers).toContain("seven hex digits of the commit");
    expect(markers).toContain(`${String(longest(BACKEND_HEALTH_ATTEMPTS))} seconds`);
    expect(markers).toContain(`${String(2 * longest(HEALTH.attempts))} seconds`);
    expect(markers).toMatch(/not cached/);
  });

  it("says a stolen key can also turn maintenance mode on and put an older release back", () => {
    const key = section("What the deploy key can do");
    expect(key).not.toContain("does no more than deploy and roll back");
    expect(key).toContain("turn maintenance mode on");
    expect(key).toContain("an older release");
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
