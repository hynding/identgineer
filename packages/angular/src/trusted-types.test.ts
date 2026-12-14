import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

// The README tells an integrator which Trusted Types policies Angular makes and what allowing each
// costs. That holds only while the installed Angular does what it does today, so it is read for it.
const require = createRequire(import.meta.url);

function bundlesOf(name: string): string {
  const directory = join(dirname(require.resolve(`${name}/package.json`)), "fesm2022");
  return readdirSync(directory)
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => readFileSync(join(directory, file), "utf8"))
    .join("\n");
}

const core = bundlesOf("@angular/core");
const compiler = bundlesOf("@angular/compiler");
const policyNames = (code: string) =>
  [...code.matchAll(/createPolicy\(\s*'([^']+)'/g)].map((match) => match[1]);

describe("the Trusted Types policies of the installed Angular", () => {
  it("are `angular` and `angular#unsafe-bypass` in the core, and `angular#unsafe-jit` in the compiler", () => {
    expect(policyNames(core)).toEqual(["angular", "angular#unsafe-bypass"]);
    expect(policyNames(compiler)).toEqual(["angular#unsafe-jit"]);
  });

  it("are made when first used, not as Angular loads", () => {
    expect(core).toMatch(
      /function getPolicy\$1\(\) \{\s*if \(policy\$1 === undefined\) \{\s*policy\$1 = null;/,
    );
    expect(core).toMatch(
      /function getPolicy\(\) \{\s*if \(policy === undefined\) \{\s*policy = null;/,
    );
  });

  it("pass every string through: the core's after its sanitiser, the bypass's as it is given", () => {
    const passThrough = /createHTML: s => s,\s*createScript: s => s,\s*createScriptURL: s => s/g;
    expect(core.match(passThrough)).toHaveLength(2);
    expect(core).toContain("return trustedHTMLFromString(safeHtml);");
    expect(core).toMatch(/function trustedHTMLFromStringBypass\(html\) \{/);
  });
});
