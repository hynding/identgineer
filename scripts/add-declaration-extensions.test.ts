import { describe, expect, it } from "vitest";
import { addDeclarationExtensions } from "./add-declaration-extensions.ts";

const FILES = new Set([
  "/pkg/dist/types/a.d.ts",
  "/pkg/dist/types/b/index.d.ts",
  "/pkg/dist/c.d.ts",
]);
const exists = (path: string) => FILES.has(path);
const run = (source: string) => addDeclarationExtensions(source, "/pkg/dist/types", exists);

describe("addDeclarationExtensions", () => {
  it("names the file a relative specifier means, as Node's ESM resolution needs", () => {
    const source = [
      'export * from "./a";',
      'export { x } from "./b";',
      'import type { C } from "../c";',
      'declare const v: import("./a").A;',
    ].join("\n");
    expect(run(source)).toBe(
      [
        'export * from "./a.js";',
        'export { x } from "./b/index.js";',
        'import type { C } from "../c.js";',
        'declare const v: import("./a.js").A;',
      ].join("\n"),
    );
  });

  it("leaves specifiers that already have an extension, packages, and unresolvable paths alone", () => {
    const source = [
      'export * from "./a.js";',
      'export * from "./data.json";',
      'import { h } from "@stencil/core";',
      'export * from "./missing";',
    ].join("\n");
    expect(run(source)).toBe(source);
  });
});
