import { resolve } from "node:path";
import { defineConfig } from "vite";

// Nothing is inlined: every script and stylesheet is a file of the page's own origin, so the page
// runs under `script-src 'self'; style-src 'self'` (the smoke test serves it with that policy).
export default defineConfig(({ mode }) => {
  // The development build (`build:development`) is React's development build, which reports a hydration
  // mismatch that the production build does not. Vite builds for production whatever the mode, unless
  // NODE_ENV says otherwise; set here, it is no shell's syntax in a script.
  if (mode === "development") process.env.NODE_ENV = "development";
  return {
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
  };
});
