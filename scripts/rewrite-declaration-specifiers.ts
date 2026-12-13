// `rewriteRelativeImportExtensions` rewrites the emitted JavaScript but leaves the declaration
// files importing `./x.ts`, which a consumer's compiler cannot be expected to resolve. The source
// writes its relative imports with the `.ts` extension, so the declarations are rewritten here.
const RELATIVE_TS_SPECIFIER = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"'\n]*)\.ts\2/g;

export function rewriteDeclarationSpecifiers(declarations: string): string {
  return declarations.replace(
    RELATIVE_TS_SPECIFIER,
    (_match, introducer: string, quote: string, path: string) =>
      `${introducer}${quote}${path}.js${quote}`,
  );
}
