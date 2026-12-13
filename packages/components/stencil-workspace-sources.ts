import ts from "typescript";

const TRANSPILED_SOURCES = [
  "/packages/variations/src/",
  "/packages/brand/src/",
  "/packages/tokens/src/",
  "/packages/identity/src/",
  "/packages/tracking/src/",
];

interface ResolvedModule {
  id: string;
  external?: boolean | "absolute" | "relative";
  moduleSideEffects?: boolean | "no-treeshake" | null;
}

interface ResolveContext {
  resolve: (
    source: string,
    importer: string | undefined,
    options: { skipSelf: boolean },
  ) => Promise<ResolvedModule | null>;
}

function isWorkspaceSource(id: string): boolean {
  // Module ids use backslashes on Windows.
  const path = id.replaceAll("\\", "/");
  return TRANSPILED_SOURCES.some((source) => path.includes(source));
}

/**
 * The workspace packages are consumed as TypeScript source. Stencil only compiles what its own
 * tsconfig includes, and including a sibling package's source would make it emit that package's
 * files next to the project's own. So the files of those packages alone are transpiled here, one by
 * one, which erases types and leaves every import as written. That is transpilation only: a type
 * error in that source is caught by `pnpm typecheck`, never by a build. The components package and
 * the site both build with it.
 */
export const transpileWorkspaceSources = {
  name: "transpile-workspace-sources",
  transform(code: string, id: string): { code: string; map: null } | null {
    if (!isWorkspaceSource(id) || !id.endsWith(".ts")) {
      return null;
    }
    const { outputText } = ts.transpileModule(code, {
      fileName: id,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
        isolatedModules: true,
      },
    });
    return { code: outputText, map: null };
  },
};

/**
 * For the site's build only. The workspace packages declare `sideEffects: false` for the bundlers
 * of the projects that install them, and this package's own build honours that, so its tarball is
 * the tree-shaken one.
 * The site has always bundled their source as modules that may have side effects, and Stencil
 * groups the lazy bundles after the modules a bundler keeps, so a bundler that read the flag would
 * regroup them and change the bytes a page loads (the brand demo is within 200 bytes of its
 * budget). For the site the flag is set back.
 */
export const keepWorkspaceSideEffects = {
  name: "keep-workspace-side-effects",
  async resolveId(
    this: ResolveContext,
    source: string,
    importer: string | undefined,
  ): Promise<ResolvedModule | null> {
    const resolved = await this.resolve(source, importer, { skipSelf: true });
    if (resolved === null || resolved.external === true || !isWorkspaceSource(resolved.id)) {
      return null;
    }
    return { ...resolved, moduleSideEffects: true };
  },
};
