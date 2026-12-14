import { resolve } from "node:path";
import { defineConfig } from "vite";

// Nothing is inlined: every script and stylesheet is a file of the page's own origin, so the page
// runs under `script-src 'self'; style-src 'self'` (the smoke test serves it with that policy).
export default defineConfig(({ mode }) => ({
  build: {
    // The development build (example.ts build) adds the page that hydrates server markup.
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        ...(mode === "development"
          ? { hydrate: resolve(import.meta.dirname, "hydrate.html") }
          : {}),
      },
    },
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
}));
