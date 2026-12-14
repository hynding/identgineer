import type { Config } from "@stencil/core";
import {
  keepWorkspaceSideEffects,
  transpileWorkspaceSources,
} from "@identgineer/components/stencil-workspace-sources";
import { siteToolchain, toolchainFingerprint, toolchainInChunkNames } from "./scripts/chunk-names";

export const config: Config = {
  namespace: "site",
  tsconfig: "tsconfig.build.json",
  // The lazy loader would otherwise inject a <style> through innerHTML to hide components before
  // hydration, which the site's policy and Trusted Types both refuse. Prerendered components are
  // drawn already, so there is nothing to hide.
  invisiblePrehydration: false,
  // The token inspector is fetched when it is opened. Left to the bundler it joins the bundle of
  // the components the sandbox's page draws at load (with the snippet gate), which it would make
  // the page fetch at once; alone, it has no component of the library to regroup.
  bundles: [{ components: ["site-sandbox-inspector"] }],
  rollupPlugins: {
    before: [transpileWorkspaceSources, keepWorkspaceSideEffects],
    // Each chunk is named by its code before it is minified: the toolchain that minifies it goes
    // into the name too (scripts/chunk-names.ts), so that a name is only ever served with one content.
    // Stencil reads this file in the site's folder (and cannot read import.meta here).
    after: [
      toolchainInChunkNames(
        toolchainFingerprint(siteToolchain(new URL(`file://${process.cwd()}/`))),
      ),
    ],
  },
  outputTargets: [
    {
      type: "www",
      serviceWorker: null,
      buildDir: "build",
      // The pages themselves are written by scripts/prerender.ts, from the hydrate build below.
      // src/assets, the icon, is copied to www/assets as it is; the head script, the variation
      // bootstrap with the site's own statement after it, is written by the prerender too.
      copy: [
        { src: "styles/site.css", dest: "assets/site.css" },
        { src: "styles/sandbox-frame.css", dest: "assets/sandbox-frame.css" },
        // The sample pictures the sandbox's picture properties take (`SAMPLE_PICTURES`).
        { src: "sandbox/pictures", dest: "assets/sandbox" },
        { src: "../node_modules/@identgineer/tokens/dist/index.css", dest: "assets/tokens.css" },
      ],
    },
    { type: "dist-hydrate-script", dir: "hydrate" },
  ],
};
