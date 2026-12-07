import type { Config } from "@stencil/core";
import { transpileWorkspaceSources } from "@identgineer/components/stencil-workspace-sources";

export const config: Config = {
  namespace: "site",
  tsconfig: "tsconfig.build.json",
  // The lazy loader would otherwise inject a <style> through innerHTML to hide components before
  // hydration, which the site's policy and Trusted Types both refuse. Prerendered components are
  // drawn already, so there is nothing to hide.
  invisiblePrehydration: false,
  rollupPlugins: { before: [transpileWorkspaceSources] },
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
        { src: "styles/sandbox.css", dest: "assets/sandbox.css" },
        { src: "styles/sandbox-frame.css", dest: "assets/sandbox-frame.css" },
        // The sample pictures the sandbox's picture properties take (`SAMPLE_PICTURES`).
        { src: "sandbox/pictures", dest: "assets/sandbox" },
        { src: "../node_modules/@identgineer/tokens/dist/index.css", dest: "assets/tokens.css" },
        // The sandbox's Try buttons are native buttons in idg-button's look, made from its own rules.
        {
          src: "../node_modules/@identgineer/components/dist/button-look.css",
          dest: "assets/button-look.css",
        },
      ],
    },
    { type: "dist-hydrate-script", dir: "hydrate" },
  ],
};
