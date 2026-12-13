import { describe, expect, it } from "vitest";
import { transpileWorkspaceSources } from "../stencil-workspace-sources";

interface Resolved {
  id: string;
  external?: boolean | "absolute" | "relative";
  moduleSideEffects?: boolean | "no-treeshake" | null;
}

const resolveWith = (resolved: Resolved | null) => (): Promise<Resolved | null> =>
  Promise.resolve(resolved);

async function resolve(resolved: Resolved | null): Promise<Resolved | null | undefined> {
  return transpileWorkspaceSources.resolveId.call(
    { resolve: resolveWith(resolved) },
    "@identgineer/brand",
    "/repo/packages/components/src/a.ts",
  );
}

describe("transpileWorkspaceSources.resolveId", () => {
  // The workspace packages say `sideEffects: false` for the bundlers of the projects that install
  // them. The site and this package have always bundled their source as if it might have side
  // effects, which is what keeps the lazy bundles, and the bytes a page loads, as they were
  // measured; a bundler that read the flag would regroup them.
  it("keeps a workspace package's source as one that may have side effects", async () => {
    expect(
      await resolve({ id: "/repo/packages/brand/src/edit-entry.ts", moduleSideEffects: false }),
    ).toEqual({ id: "/repo/packages/brand/src/edit-entry.ts", moduleSideEffects: true });
  });

  it("leaves the other packages as the resolver judged them", async () => {
    expect(
      await resolve({ id: "/repo/node_modules/some-pure/index.js", moduleSideEffects: false }),
    ).toBeNull();
  });

  it("leaves a module that is not resolved to the resolvers after it", async () => {
    expect(await resolve(null)).toBeNull();
  });

  it("leaves an external module alone", async () => {
    expect(
      await resolve({
        id: "/repo/packages/brand/src/x.ts",
        external: true,
        moduleSideEffects: false,
      }),
    ).toBeNull();
  });
});
