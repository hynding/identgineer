import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Apache over the strapi-php app's .htaccess files. Kept out of the root config, whose pnpm test runs
// where no Apache is installed: the site-apache CI job runs these, or IDG_APACHE names an Apache
// (apps/site/README.md, "Apache").
export default defineConfig({
  test: {
    name: "cms-apache",
    // Run from the repository root (pnpm vitest run --config cms/vitest.apache.config.ts).
    root: fileURLToPath(new URL(".", import.meta.url)),
    include: ["tests/**/*.apache.test.ts"],
    // One Apache at a time, on one port.
    fileParallelism: false,
    hookTimeout: 30_000,
  },
});
