import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGE_DIRECTORY = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = join(PACKAGE_DIRECTORY, "src");

interface Manifest {
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies: Record<string, string>;
}

function readPackage(): Manifest {
  return JSON.parse(readFileSync(join(PACKAGE_DIRECTORY, "package.json"), "utf8")) as Manifest;
}

/** The shipped source files, by path from src, with the packages each imports from. */
function importsBySourceFile(): Map<string, string[]> {
  const files = readdirSync(SOURCE, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !file.endsWith(".test.ts") && !file.endsWith("test-support.ts"));
  return new Map(
    files.map((file) => {
      const specifiers = [
        ...readFileSync(file, "utf8").matchAll(/(?:from|import) "([^".][^"]*)"/g),
      ].map((match) => match[1] ?? "");
      return [relative(SOURCE, file), specifiers];
    }),
  );
}

describe("the package's dependencies", () => {
  it("asks for Angular's core, and its forms only as an optional peer, both from 22.0.2", () => {
    const { peerDependencies, peerDependenciesMeta } = readPackage();
    expect(peerDependencies).toEqual({ "@angular/core": "^22.0.2", "@angular/forms": "^22.0.2" });
    expect(peerDependenciesMeta).toEqual({ "@angular/forms": { optional: true } });
  });

  it("imports @angular/forms only in the forms entry, and nothing of Angular but its core and forms", () => {
    const angularImports = [...importsBySourceFile()].flatMap(([file, specifiers]) =>
      specifiers
        .filter((specifier) => specifier.startsWith("@angular/"))
        .map((specifier) => `${file.startsWith("forms/") ? "forms" : "main"} ${specifier}`),
    );
    expect(new Set(angularImports)).toEqual(
      new Set(["main @angular/core", "forms @angular/core", "forms @angular/forms"]),
    );
  });

  it("has the forms entry reach the token by the name of the entry that holds it, so that both share one", () => {
    const formsImports = [...importsBySourceFile()]
      .filter(([file]) => file.startsWith("forms/"))
      .flatMap(([, specifiers]) => specifiers)
      .filter((specifier) => specifier.startsWith("@identgineer/"));
    expect(formsImports).toEqual(["@identgineer/angular/element-wrapper"]);
    const relativeImports = readFileSync(join(SOURCE, "forms/value-accessor.ts"), "utf8").match(
      /from "\.\.\//g,
    );
    expect(relativeImports).toBeNull();
  });

  it("keeps the components as an exact dependency, not a peer", () => {
    const { dependencies, peerDependencies } = readPackage();
    expect(dependencies).toEqual({ "@identgineer/components": "workspace:*" });
    expect(peerDependencies).not.toHaveProperty("@identgineer/components");
  });

  it("develops against the newest Angular the example is written for, every package pinned exactly", () => {
    const { devDependencies } = readPackage();
    for (const name of ["core", "common", "compiler", "compiler-cli", "forms"]) {
      expect(devDependencies[`@angular/${name}`], name).toBe("22.3.3");
    }
    for (const [name, range] of Object.entries(devDependencies)) {
      expect(range, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});

describe("the package's build", () => {
  it("compiles partially, in the Angular package format, so that any Angular of the range links it", () => {
    const workspace = JSON.parse(readFileSync(join(PACKAGE_DIRECTORY, "angular.json"), "utf8")) as {
      projects: Record<
        string,
        { architect: { build: { builder: string; options: { tsConfig: string } } } }
      >;
    };
    const build = workspace.projects.angular?.architect.build;
    expect(build?.builder).toBe("@angular/build:library");
    const config = JSON.parse(
      readFileSync(join(PACKAGE_DIRECTORY, build?.options.tsConfig ?? ""), "utf8"),
    ) as { angularCompilerOptions: Record<string, unknown> };
    expect(config.angularCompilerOptions).toMatchObject({
      compilationMode: "partial",
      strictTemplates: true,
    });
  });
});
