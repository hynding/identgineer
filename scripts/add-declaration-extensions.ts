import { resolve } from "node:path";

const RELATIVE_SPECIFIER = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"'\n]*)\2/g;
const HAS_EXTENSION = /\.(js|mjs|cjs|json|css|d\.ts)$/;

/**
 * Stencil writes the relative imports of its declaration files without an extension, which a
 * project resolving modules the way Node does (`nodenext`) cannot follow. Each is given the
 * extension of the file it means, but only when that file is there to be found.
 */
export function addDeclarationExtensions(
  declarations: string,
  directory: string,
  exists: (path: string) => boolean,
): string {
  return declarations.replace(
    RELATIVE_SPECIFIER,
    (match, introducer: string, quote: string, specifier: string) => {
      if (HAS_EXTENSION.test(specifier)) return match;
      const base = resolve(directory, specifier);
      if (exists(`${base}.d.ts`)) return `${introducer}${quote}${specifier}.js${quote}`;
      if (exists(`${base}/index.d.ts`)) {
        return `${introducer}${quote}${specifier.replace(/\/$/, "")}/index.js${quote}`;
      }
      return match;
    },
  );
}
