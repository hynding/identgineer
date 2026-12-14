import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MODELS } from "../../../scripts/wrapper-generator/models.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const readme = read("../README.md");
const manifest = JSON.parse(read("../package.json")) as {
  peerDependencies: Record<string, string>;
};
const flat = readme.split(/\s+/).join(" ");

/** The rows of the README's table of models: `<idg-input>`, `value`, `idgInput`. */
function tableRows(): string[][] {
  return readme
    .split("\n")
    .filter((line) => line.startsWith("| `<idg-"))
    .map((line) =>
      line
        .split("|")
        .map((cell) => cell.trim().replaceAll("`", ""))
        .filter(Boolean),
    );
}

const byElement = (left: string[], right: string[]) =>
  (left[0] ?? "").localeCompare(right[0] ?? "");

describe("the table of models in the README", () => {
  it("is the table of the generator: the same elements, properties and events", () => {
    const written = tableRows().sort(byElement);
    const generated = Object.entries(MODELS)
      .map(([tag, { property, event }]) => [`<${tag}>`, property, event])
      .sort(byElement);
    expect(written).toEqual(generated);
  });

  it("says how many elements have a model", () => {
    const count = Object.keys(MODELS).length;
    expect(flat).toContain(
      `${["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"][count] ?? "?"} elements have a model`,
    );
  });
});

describe("what the README says of the peers and of the cases that surprise", () => {
  it("states the peer ranges the manifest asks for", () => {
    for (const [name, range] of Object.entries(manifest.peerDependencies)) {
      expect(flat).toContain(`\`${name}\`, \`${range}\``);
    }
  });

  it("names the advisories that set the floor", () => {
    expect(flat).toContain("GHSA-hh8m-fm6v-7cvg");
    expect(flat).toContain("GHSA-p297-fm68-3q8c");
  });

  it("names the empty-glob warning of an app's build, and says that what it warns of never runs", () => {
    expect(flat).toContain('`import("./**/*.entry.js*")`');
    expect(flat).toContain("[empty-glob]");
    expect(flat).toContain("never runs");
  });

  it("says that an output never emits, and that a bubbled event of the same name reaches the handler", () => {
    expect(flat).toContain("the output itself never emits");
    expect(flat).toContain("an event of the same name that bubbles from an element inside it");
  });

  it("names every Trusted Types policy of Angular that its test reads", () => {
    for (const name of ["angular", "angular#unsafe-bypass", "angular#unsafe-jit"]) {
      expect(flat).toContain(`- \`${name}\`:`);
    }
  });
});
