import { resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// Nothing is inlined: every script and stylesheet is a file of the page's own origin, so the page
// runs under `script-src 'self'; style-src 'self'` (the smoke test serves it with that policy). Vue
// is the runtime-only build, which Vite resolves `vue` to: the templates are compiled here, at build
// time, so nothing compiles a template in the browser, which would need `unsafe-eval`.
export default defineConfig(({ mode }) => {
  // The development build (`build:development`) is Vue's development build, which reports a hydration
  // mismatch that the production build does not. Vite builds for production whatever the mode, unless
  // NODE_ENV says otherwise; set here, it is no shell's syntax in a script.
  if (mode === "development") process.env.NODE_ENV = "development";
  return {
    plugins: [vue()],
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
