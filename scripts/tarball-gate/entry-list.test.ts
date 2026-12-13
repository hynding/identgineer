import { describe, expect, it } from "vitest";
import { listEntries } from "./entry-list.ts";

const FILES = [
  "dist/index.js",
  "dist/index.d.ts",
  "dist/a.css",
  "dist/themes/dark.css",
  "dist/themes/light.css",
];

describe("listEntries", () => {
  it("names the import specifier of every exports key, and its file", () => {
    const entries = listEntries(
      "@identgineer/example",
      {
        ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
        "./a.css": "./dist/a.css",
        "./extra": { types: "./dist/index.d.ts", import: "./dist/index.js" },
      },
      FILES,
    );
    expect(entries).toEqual([
      { specifier: "@identgineer/example", file: "dist/index.js", typed: true },
      { specifier: "@identgineer/example/a.css", file: "dist/a.css", typed: false },
      { specifier: "@identgineer/example/extra", file: "dist/index.js", typed: true },
    ]);
  });

  it("expands a wildcard key into one entry for each file it matches", () => {
    const entries = listEntries(
      "@identgineer/example",
      { "./themes/*.css": "./dist/themes/*.css" },
      FILES,
    );
    expect(entries).toEqual([
      {
        specifier: "@identgineer/example/themes/dark.css",
        file: "dist/themes/dark.css",
        typed: false,
      },
      {
        specifier: "@identgineer/example/themes/light.css",
        file: "dist/themes/light.css",
        typed: false,
      },
    ]);
  });

  it("refuses a key with more than one star, naming the package and the key", () => {
    expect(() =>
      listEntries("@identgineer/example", { "./a/*/*.css": "./dist/*.css" }, FILES),
    ).toThrow('@identgineer/example: exports["./a/*/*.css"] has more than one "*" in its key');
  });

  it("refuses a target with more than one star, naming the package and the key", () => {
    expect(() =>
      listEntries("@identgineer/example", { "./a/*.css": "./dist/*/*.css" }, FILES),
    ).toThrow(
      '@identgineer/example: exports["./a/*.css"] has more than one "*" in its target ./dist/*/*.css',
    );
  });
});
