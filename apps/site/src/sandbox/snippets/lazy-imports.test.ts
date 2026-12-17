import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The panel and its writers are fetched apart from the page. A module that they and the page (or
// the gate) both import at run time is a script of its own that every visit fetches, once more for
// the preview frame, with the site's headers: it cost the sandbox two requests, about 8 KB of the
// bytes its budget counts. So what the panel's modules take from outside the panel they take as
// types, which are not imported at run time, and the page hands them the rest as properties.

const HERE = dirname(fileURLToPath(import.meta.url));
const PANEL = join(HERE, "../../components/site-sandbox-snippets");

const PANEL_FILES = [
  ...readdirSync(HERE)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "fixtures.ts")
    // The gate imports this one, and passes what the panel needs of it as a property.
    .filter((name) => name !== "frameworks.ts")
    .map((name) => join(HERE, name)),
  ...readdirSync(PANEL).map((name) => join(PANEL, name)),
];

/**
 * The modules a file takes anything from at run time: no `import type`, no all-type specifiers, and
 * every import for its effects alone.
 */
function runTimeImports(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(
    /^(?:import\s*["']([^"']+)["']|(import|export)(\s+type)?\s*([^;'"]*?)\s*from\s*["']([^"']+)["'])/gm,
  )) {
    const [, effectOnly, , typeOnly, specifiers, from] = match;
    if (effectOnly !== undefined) {
      found.push(effectOnly);
      continue;
    }
    if (typeOnly !== undefined) continue;
    const names = (specifiers ?? "")
      .replace(/[{}]/g, "")
      .split(",")
      .map((name) => name.trim());
    if (names.length > 0 && names.every((name) => name === "" || name.startsWith("type ")))
      continue;
    found.push(from ?? "");
  }
  return found;
}

describe("the modules of the lazily loaded snippet panel", () => {
  it("read what a file imports for its effects alone, which joins its chunk as any import does", () => {
    expect(
      runTimeImports(
        [
          'import "../slot-content";',
          "import './catalogue.ts'",
          'import type { Tab } from "./frameworks";',
          'export { writer } from "./writer";',
        ].join("\n"),
      ),
    ).toEqual(["../slot-content", "./catalogue.ts", "./writer"]);
  });

  it("find them", () => {
    expect(PANEL_FILES.length).toBeGreaterThan(8);
  });

  it.each(PANEL_FILES.map((file) => [file.slice(HERE.length - 20), file] as const))(
    "import nothing outside the panel at run time but Stencil: %s",
    (_name, file) => {
      const outside = runTimeImports(readFileSync(file, "utf8")).filter(
        (from) =>
          from !== "@stencil/core" &&
          !from.startsWith("./") &&
          !from.endsWith("/snippets") &&
          !from.includes("/sandbox/snippets/"),
      );
      expect(outside).toEqual([]);
    },
  );

  it.each(PANEL_FILES.map((file) => [file.slice(HERE.length - 20), file] as const))(
    "import the tab list and the checker of slot content as types only: %s",
    (_name, file) => {
      const shared = runTimeImports(readFileSync(file, "utf8")).filter((from) =>
        /(^|\/)(frameworks|slot-content|catalogue|state|frame-preview|protocol)(\.ts)?$/.test(from),
      );
      expect(shared).toEqual([]);
    },
  );
});
