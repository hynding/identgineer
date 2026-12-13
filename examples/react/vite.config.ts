import { defineConfig } from "vite";

// Nothing is inlined: every script and stylesheet is a file of the page's own origin, so the page
// runs under `script-src 'self'; style-src 'self'` (the smoke test serves it with that policy).
export default defineConfig({
  build: {
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
});
