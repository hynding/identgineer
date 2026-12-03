import { defineConfig } from "vitest/config";

// The tests that drive a real browser through Lighthouse. The unit tests of the budget check run
// with the rest (the root config); these need Chromium, which only the Lighthouse job installs.
export default defineConfig({
  test: {
    name: "site-lighthouse",
    include: ["lighthouse/**/*.lighthouse.test.ts"],
    // A measurement is three page loads of several seconds each, on a slowed-down CPU.
    testTimeout: 180_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
