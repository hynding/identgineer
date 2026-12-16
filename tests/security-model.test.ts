import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MODEL_PATH = join(ROOT, "docs/SECURITY-MODEL.md");
const MODEL = existsSync(MODEL_PATH) ? readFileSync(MODEL_PATH, "utf8") : "";
const POLICY = readFileSync(join(ROOT, "SECURITY.md"), "utf8");

const AREAS = [
  "Identity",
  "Tracking ingestion",
  "The sandbox",
  "The brand editor",
  "The packages",
  "CI and release",
  "Deployment to shared hosting",
] as const;

const TOP_LEVEL = new Set(readdirSync(ROOT).filter((name) => name !== "node_modules"));

const THREAT_COLUMNS = ["Threat", "Control", "Test", "Open"];

/** The cells of a table row, trimmed, or none for a line that is not one. */
function cellsOf(line: string): string[] {
  if (!line.startsWith("|") || !line.endsWith("|")) return [];
  return line
    .slice(1, -1)
    .split(" | ")
    .map((cell) => cell.trim());
}

/** The index of the threat table's header line, or -1. */
function threatHeader(lines: readonly string[]): number {
  return lines.findIndex((line) => cellsOf(line).join("|") === THREAT_COLUMNS.join("|"));
}

/** The text under a second-level heading, up to the next one. */
function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  if (start === -1) return "";
  const rest = markdown.slice(start + heading.length + 5);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

/** Every code span that names a file or folder of the repository rather than a value. */
function repositoryPaths(text: string): string[] {
  return [...text.matchAll(/`([^`\s]+)`/g)]
    .map((match) => match[1] ?? "")
    .filter((span) => !/[*<>{}$:=]/.test(span) && !span.startsWith("@"))
    .filter(
      (span) =>
        TOP_LEVEL.has(span.split("/")[0] ?? "") ||
        /\.(?:md|json|ya?ml|ts|js|cjs|php|example)$/.test(span),
    );
}

interface ThreatRow {
  readonly area: string;
  readonly threat: string;
  readonly control: string;
  readonly test: string;
  readonly open: string;
}

/** The rows of every threat table, with the area each sits under. */
function threatRows(): ThreatRow[] {
  return AREAS.flatMap((area) => {
    const lines = section(MODEL, area).split("\n");
    const header = threatHeader(lines);
    if (header === -1) return [];
    const rows: ThreatRow[] = [];
    for (const line of lines.slice(header + 2)) {
      const cells = cellsOf(line);
      if (cells.length === 0) break;
      const [threat = "", control = "", test = "", open = ""] = cells;
      rows.push({ area, threat, control, test, open });
    }
    return rows;
  });
}

const TEST_FILE = /(?:\.test\.ts|\.browser\.ts|Test\.php)$/;

// The threat model is only worth what its references are: each claim names the file that holds
// the control and the test that holds the claim, and this test keeps every one of them real.
describe("docs/SECURITY-MODEL.md", () => {
  it("exists and is linked from SECURITY.md", () => {
    expect(MODEL).not.toBe("");
    expect(POLICY).toContain("(docs/SECURITY-MODEL.md)");
  });

  it("covers each area with its assets, actors, trust boundaries and data flows, and a threat table", () => {
    for (const area of AREAS) {
      const text = section(MODEL, area);
      expect(text, area).not.toBe("");
      for (const part of ["Assets", "Actors", "Trust boundaries", "Data flows"]) {
        expect(text, `${area}: ${part}`).toContain(`**${part}**`);
      }
      expect(threatHeader(text.split("\n")), area).toBeGreaterThanOrEqual(0);
    }
  });

  it("names, for every threat, a control file, a test file and what remains open", () => {
    const rows = threatRows();
    expect(rows.length).toBeGreaterThanOrEqual(AREAS.length * 3);
    for (const row of rows) {
      const label = `${row.area}: ${row.threat}`;
      expect(row.threat, label).not.toBe("");
      expect(repositoryPaths(row.control).length, label).toBeGreaterThan(0);
      expect(
        repositoryPaths(row.test).some((path) => TEST_FILE.test(path)),
        label,
      ).toBe(true);
      expect(row.open, label).not.toBe("");
    }
    for (const area of AREAS) {
      expect(rows.filter((row) => row.area === area).length, area).toBeGreaterThan(0);
    }
  });

  it("names only files and folders that exist", () => {
    const paths = repositoryPaths(MODEL);
    expect(paths.length).toBeGreaterThan(40);
    for (const path of paths) expect(existsSync(join(ROOT, path)), path).toBe(true);
  });

  it("quotes only test titles that the test file it names holds", () => {
    let quoted = 0;
    for (const row of threatRows()) {
      for (const match of row.test.matchAll(/`([^`]+)` \(([^)]*)\)/g)) {
        const path = match[1] ?? "";
        const file = join(ROOT, path);
        const source =
          existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : "";
        for (const title of (match[2] ?? "").matchAll(/"([^"]+)"/g)) {
          quoted += 1;
          expect(source, `${path}: ${title[1] ?? ""}`).toContain(title[1] ?? "");
        }
      }
    }
    expect(quoted).toBeGreaterThan(10);
  });

  it("says that it checks a quoted title exists, not that the test proves the control", () => {
    expect(MODEL).toMatch(
      /checks\s+that\s+each\s+quoted\s+title\s+is\s+in\s+its\s+file[^.]*not\s+that\s+the\s+test\s+proves/,
    );
  });

  it("names the threats a pull request could use against the checks themselves", () => {
    const text = section(MODEL, "CI and release");
    expect(text).toContain("`.github/CODEOWNERS`");
    expect(text).toContain("`tests/codeowners.test.ts`");
    expect(text).toMatch(/Playwright/);
    expect(text).toMatch(/pushed directly to `main`/);
  });

  it("leaves the site's header delivery on shared hosting to issue 143", () => {
    expect(section(MODEL, "Deployment to shared hosting")).toContain(
      "https://github.com/hynding/identgineer/issues/143",
    );
  });

  it("names the Scorecard checks the repository cannot meet yet, and why", () => {
    const text = section(MODEL, "CI and release");
    for (const check of ["Branch-Protection", "Signed-Releases", "Code-Review"]) {
      expect(text, check).toContain(check);
    }
  });
});
