import { defineConfig } from "vitest/config";

// The tests that run a real Apache over the built site with its .htaccess. The unit tests of the
// comparison run with the rest (the root config); these need Apache, which only the Apache job
// installs (or IDG_APACHE names: apps/site/README.md, "Apache").
export default defineConfig({
  test: {
    name: "site-apache",
    include: ["apache/**/*.apache.test.ts"],
    // One Apache at a time, on one port.
    fileParallelism: false,
  },
});
