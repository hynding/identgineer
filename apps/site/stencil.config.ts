import type { Config } from "@stencil/core";
import { cssWhitespace } from "@identgineer/components/css-whitespace";
import {
  keepWorkspaceSideEffects,
  transpileWorkspaceSources,
} from "@identgineer/components/stencil-workspace-sources";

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
  //
  // Components used together are bundled together: a parent with the children it holds, and the
  // layout primitives as one family, as the menu's already are. Each bundle is a name in the lazy
  // loader's map, which every page loads (and the sandbox's page twice, with its frame), and a name
  // carries the 48 bits of digest its bytes are named by (`scripts/content-names.ts`), which do not
  // compress: eight fewer names keep every page's JavaScript within the budget it had before the
  // chunks were named by their bytes (README, "The budgets"). A family's page, and a preview of one
  // of its members, loads the family's other members too, about 1.5 KB.
  bundles: [
    { components: ["site-sandbox-inspector"] },
    // Left to the bundler, the profile joins the registration and the password reset, which only
    // the account's pages draw too, and every one of those pages would fetch all three.
    { components: ["idg-profile"] },
    // Left to the bundler, the alert joins the button and the field, as the account's views draw
    // all three, and every page with a button or a field would fetch it, about 1 KB.
    { components: ["idg-alert"] },
    { components: ["idg-breadcrumb", "idg-breadcrumb-item"] },
    { components: ["idg-accordion", "idg-accordion-item"] },
    { components: ["idg-toast-region", "idg-toast"] },
    {
      components: [
        "idg-stack",
        "idg-divider",
        "idg-grid",
        "idg-cover",
        "idg-switcher",
        "idg-sidebar",
      ],
    },
  ],
  rollupPlugins: {
    before: [transpileWorkspaceSources, keepWorkspaceSideEffects],
  },
  // Every component's stylesheet, the library's from its collection included, without the
  // whitespace the minifier leaves (scripts/css-whitespace.ts in the components package): each page
  // loads them, and a server-drawn component carries its own in each copy.
  plugins: [cssWhitespace],
  outputTargets: [
    {
      type: "www",
      serviceWorker: null,
      buildDir: "build",
      // The pages themselves are written by scripts/prerender.ts, from the hydrate build below.
      // src/assets, the icon, is copied to www/assets as it is; the head script, the variation
      // bootstrap with the site's own statement after it, is written by the prerender too, and so are
      // the site's and the frame's stylesheets, without their comments.
      copy: [
        // The sample pictures the sandbox's picture properties take (`SAMPLE_PICTURES`).
        { src: "sandbox/pictures", dest: "assets/sandbox" },
        { src: "../node_modules/@identgineer/tokens/dist/index.css", dest: "assets/tokens.css" },
      ],
    },
    { type: "dist-hydrate-script", dir: "hydrate" },
  ],
};
