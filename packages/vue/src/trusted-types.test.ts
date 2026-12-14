import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// The README tells an integrator what allowing Vue's Trusted Types policy means. It holds only while
// Vue's policy does what it does today, so the installed Vue is read for it.
const require = createRequire(import.meta.url);
const runtime = readFileSync(
  require.resolve("@vue/runtime-dom/dist/runtime-dom.cjs.js", {
    paths: [require.resolve("vue/package.json")],
  }),
  "utf8",
);

describe("the Trusted Types policy of the installed Vue", () => {
  it("is called `vue`, and passes every string through as markup", () => {
    expect(runtime).toMatch(/createPolicy\(\s*["']vue["']/);
    expect(runtime).toMatch(/createHTML:\s*\(val\)\s*=>\s*val/);
  });

  it("is what Vue sets markup from a string through: a run of static elements, and v-html", () => {
    expect(runtime).toContain("unsafeToTrustedHTML");
    expect(runtime).toMatch(/templateContainer\.innerHTML\s*=\s*unsafeToTrustedHTML/);
    expect(runtime).toMatch(/key === "innerHTML" \? unsafeToTrustedHTML\(value\)/);
  });
});
