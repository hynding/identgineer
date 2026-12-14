// A module is searched as text, not parsed: the packed files are built output, where an import is
// always written as `from "x"`, `import "x"`, `import("x")` or, in CommonJS, `require("x")`, and
// minified output drops the spaces.
const SPECIFIER_FORMS: readonly RegExp[] = [
  /\bfrom\s*(["'])([^"'\n]+)\1/g,
  /\bimport\s*(["'])([^"'\n]+)\1/g,
  /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
  /\brequire\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
];

export function packageOfSpecifier(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

// What a package specifier can look like: this rejects the text between two strings.
const PACKAGE_SPECIFIER = /^(@[\w.~-]+\/)?[\w.~-]+(\/[\w.~@/-]*)?$/;

function isBare(specifier: string): boolean {
  return (
    PACKAGE_SPECIFIER.test(specifier) &&
    !/^(\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(specifier) &&
    specifier !== "." &&
    specifier !== ".."
  );
}

/** The packages a module imports, each once, sorted. */
export function bareImports(source: string): string[] {
  const packages = new Set<string>();
  for (const form of SPECIFIER_FORMS) {
    for (const match of source.matchAll(form)) {
      const specifier = match[2];
      if (specifier !== undefined && isBare(specifier)) packages.add(packageOfSpecifier(specifier));
    }
  }
  return [...packages].sort();
}
