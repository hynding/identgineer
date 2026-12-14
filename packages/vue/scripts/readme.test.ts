import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MODELS } from "../../../scripts/wrapper-generator/models.ts";

const readme = readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8");

/** The rows of the README's table of models: `<IdgInput>`, `value`, `idgInput`. */
function tableRows(): string[][] {
  return readme
    .split("\n")
    .filter((line) => line.startsWith("| `<Idg"))
    .map((line) =>
      line
        .split("|")
        .map((cell) => cell.trim().replaceAll("`", ""))
        .filter(Boolean),
    );
}

const pascal = (tag: string) =>
  tag
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");

const byElement = (left: string[], right: string[]) =>
  (left[0] ?? "").localeCompare(right[0] ?? "");

describe("the table of models in the README", () => {
  it("is the table of the generator: the same elements, properties and events", () => {
    const written = tableRows().sort(byElement);
    const generated = Object.entries(MODELS)
      .map(([tag, { property, event }]) => [`<${pascal(tag)}>`, property, event])
      .sort(byElement);
    expect(written).toEqual(generated);
  });

  it("says how many elements have a model", () => {
    expect(readme).toContain(
      `${["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"][Object.keys(MODELS).length] ?? "?"} elements have a \`v-model\``,
    );
  });
});

describe("what the README says of the cases that surprise", () => {
  const flat = readme.split(/\s+/).join(" ");

  it("names the modifiers it supports on the text controls", () => {
    expect(flat).toContain("`.trim`");
    expect(flat).toContain("`.number`");
    expect(flat).toContain("`.lazy`");
  });

  it("says that a parent that updates later undoes keystrokes, and shows keeping a local state", () => {
    expect(flat).toContain("undoes what the user typed");
    expect(flat).toContain("debounce the side effect, not the state");
  });

  it("says that an explicit prop wins over v-model, with a development warning", () => {
    expect(flat).toContain("the explicit prop wins and the model is never written");
  });

  it("says what a component in a named slot must do to keep its slot", () => {
    expect(flat).toContain("Wrap the component in an element");
  });
});
