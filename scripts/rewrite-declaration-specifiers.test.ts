import { describe, expect, it } from "vitest";
import { rewriteDeclarationSpecifiers } from "./rewrite-declaration-specifiers.ts";

describe("rewriteDeclarationSpecifiers", () => {
  it("turns a relative .ts specifier of an import or export into .js", () => {
    const source = [
      'import type { A } from "./a.ts";',
      'export { b } from "../b.ts";',
      'export type * from "./nested/c.ts";',
      'import "./side.ts";',
    ].join("\n");
    expect(rewriteDeclarationSpecifiers(source)).toBe(
      [
        'import type { A } from "./a.js";',
        'export { b } from "../b.js";',
        'export type * from "./nested/c.js";',
        'import "./side.js";',
      ].join("\n"),
    );
  });

  it("rewrites an import type expression", () => {
    expect(rewriteDeclarationSpecifiers('declare const x: import("./a.ts").A;')).toBe(
      'declare const x: import("./a.js").A;',
    );
  });

  it("leaves package specifiers, json files and .d.ts specifiers alone", () => {
    const source = [
      'import type { A } from "@identgineer/tokens/theme-pipeline";',
      'import data from "./data.json" with { type: "json" };',
      'import type { B } from "./b.js";',
      'import type { C } from "node:fs";',
    ].join("\n");
    expect(rewriteDeclarationSpecifiers(source)).toBe(source);
  });

  it("leaves a .ts mentioned in a comment or a string that is not a specifier alone", () => {
    const source = '/** See ./a.ts for why. */\nexport declare const NAME: "./a.ts";';
    expect(rewriteDeclarationSpecifiers(source)).toBe(source);
  });

  it("rewrites a single-quoted specifier", () => {
    expect(rewriteDeclarationSpecifiers("export * from './a.ts';")).toBe("export * from './a.js';");
  });
});
