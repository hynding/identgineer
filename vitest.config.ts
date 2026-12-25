import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "workspace",
          include: ["tests/**/*.test.ts", "scripts/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "tokens",
          include: ["packages/tokens/src/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "brand",
          include: ["packages/brand/src/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "variations",
          include: ["packages/variations/src/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "identity",
          include: ["packages/identity/src/**/*.test.ts"],
          exclude: ["**/node_modules/**", "**/*.live.test.ts"],
          // Every identity test runs on a manual clock in well under a second: a regression that
          // waits forever (a lock requested by its own holder) fails fast instead of hanging CI.
          testTimeout: 3_000,
          hookTimeout: 3_000,
          // The memory lock manager tracks lock holders with AsyncLocalStorage; this flag (the
          // default from Node 24) makes that tracking cost nothing instead of slowing every promise.
          execArgv: ["--experimental-async-context-frame"],
        },
      },
      {
        test: {
          // The SDK against a running strapi-php backend (pnpm contract:live). Skipped unless
          // IDENTITY_LIVE_BACKEND names the description cms/scripts/live-backend.js writes.
          name: "identity-live",
          include: ["packages/identity/src/**/*.live.test.ts"],
          // Real HTTP and bcrypt: seconds, not milliseconds. One PHP server per setting serves one
          // request at a time, so the files run one after another.
          testTimeout: 30_000,
          hookTimeout: 30_000,
          fileParallelism: false,
          execArgv: ["--experimental-async-context-frame"],
        },
      },
      {
        test: {
          name: "tracking",
          include: ["packages/tracking/src/**/*.test.ts"],
          // Every tracking test runs on a manual clock in well under a second: a flush that
          // never settles fails fast instead of hanging CI.
          testTimeout: 3_000,
          hookTimeout: 3_000,
        },
      },
      {
        test: {
          name: "react",
          include: ["packages/react/{src,scripts}/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "vue",
          include: ["packages/vue/{src,scripts}/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "angular",
          include: ["packages/angular/{src,scripts}/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "cms",
          include: ["cms/tests/**/*.test.ts"],
          // Apache's run from cms/vitest.apache.config.ts, in the job that installs Apache.
          exclude: [
            "**/node_modules/**",
            "cms/tests/**/*.apache.test.ts",
            "cms/tests/**/*.live.test.ts",
            "cms/tests/**/*.strapi.test.ts",
          ],
        },
      },
      {
        test: {
          // The generated Strapi project itself, booted in the test's process
          // (pnpm contract:strapi). Skipped unless IDENTITY_LIVE_STRAPI names the folder
          // cms/scripts/live-strapi.js compiles it in.
          name: "cms-strapi",
          include: ["cms/tests/**/*.strapi.test.ts"],
          // Strapi's boot, then a bcrypt check for every sign-in at every point of a request.
          testTimeout: 60_000,
          hookTimeout: 120_000,
          pool: "forks",
        },
      },
      {
        test: {
          // A running strapi-php backend's answers (pnpm contract:live). Skipped unless
          // IDENTITY_LIVE_BACKEND names the description cms/scripts/live-backend.js writes.
          name: "cms-live",
          include: ["cms/tests/**/*.live.test.ts"],
          testTimeout: 30_000,
          hookTimeout: 30_000,
          fileParallelism: false,
        },
      },
      "packages/components/vitest.*.config.ts",
      {
        test: {
          name: "site",
          include: ["apps/site/{src,scripts,checks,browser,lighthouse,apache}/**/*.test.ts"],
          // The Lighthouse tests that drive a browser run in the Lighthouse job
          // (apps/site/vitest.lighthouse.config.ts), where the browser is installed, and those that
          // run Apache in the Apache job (apps/site/vitest.apache.config.ts), which installs it.
          exclude: ["**/node_modules/**", "**/*.lighthouse.test.ts", "**/*.apache.test.ts"],
        },
      },
    ],
  },
});
