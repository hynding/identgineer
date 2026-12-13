import { describe, expect, it } from "vitest";
import { bareImports, packageOfSpecifier } from "./bare-imports.ts";

describe("packageOfSpecifier", () => {
  it.each([
    ["react", "react"],
    ["react/jsx-runtime", "react"],
    ["@stencil/core/internal/client", "@stencil/core"],
    ["@identgineer/brand", "@identgineer/brand"],
  ])("%s is the package %s", (specifier, name) => {
    expect(packageOfSpecifier(specifier)).toBe(name);
  });
});

describe("bareImports", () => {
  it("lists the packages a module imports, in every written form, once each", () => {
    const source = [
      'import { a } from "@identgineer/tokens";',
      "import b from '@identgineer/tokens/contrast';",
      'export * from "zod";',
      'import "side-effect";',
      'const c = await import("lazy-one");',
      'import{h}from"@stencil/core/internal/client";',
      'import type { T } from "types-only";',
    ].join("\n");
    expect(bareImports(source)).toEqual(
      [
        "@identgineer/tokens",
        "lazy-one",
        "side-effect",
        "types-only",
        "zod",
        "@stencil/core",
      ].sort(),
    );
  });

  it("lists the packages a CommonJS module requires, spaced or minified", () => {
    const source = [
      'const a = require("left-pad");',
      "const b = require( '@stencil/core/internal/client' );",
      'var c=require("minified")',
      'const d = require("./local.js");',
      'const e = require("node:fs");',
    ].join("\n");
    expect(bareImports(source)).toEqual(["@stencil/core", "left-pad", "minified"]);
  });

  it("does not take a string that ends in the word from for an import", () => {
    expect(bareImports('const x={label:"from",primary:"yes"};')).toEqual([]);
  });

  it("skips relative specifiers, node: builtins and absolute urls", () => {
    const source = [
      'import "./a.js";',
      'import "../b.js";',
      'import { x } from "node:fs";',
      'import y from "https://cdn.example/y.js";',
      'import z from "/abs.js";',
    ].join("\n");
    expect(bareImports(source)).toEqual([]);
  });
});
