import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { readElements } from "../../../scripts/wrapper-generator/read-elements.ts";

const ENTRY = fileURLToPath(new URL("./index.ts", import.meta.url));
const DECLARATIONS = fileURLToPath(
  new URL("../../components/src/components.d.ts", import.meta.url),
);
const TAGS = readElements(readFileSync(DECLARATIONS, "utf8")).map((element) => element.tag);
const work = mkdtempSync(join(tmpdir(), "idg-vue-shake-"));
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

/** The code of a bundle of an app that imports only `wrappers`, built for `environment`. */
async function bundleOf(
  wrappers: string[],
  environment: "production" | "development" = "production",
): Promise<string> {
  const entry = join(work, `${wrappers.join("-")}-${environment}.ts`);
  // The result is used, so that the bundler cannot drop the import as unused.
  writeFileSync(
    entry,
    `import { ${wrappers.join(", ")} } from ${JSON.stringify(ENTRY)};\nglobalThis.used = [${wrappers.join(", ")}];\n`,
  );
  const output = await build({
    root: work,
    configFile: false,
    logLevel: "silent",
    // Said outright: the tests run with NODE_ENV=test, which Vite would otherwise put in the bundle.
    define: { "process.env.NODE_ENV": JSON.stringify(environment) },
    build: { write: false, minify: false, lib: false, rolldownOptions: { input: entry } },
  });
  const chunks = (Array.isArray(output) ? output : [output]).flatMap((result) =>
    "output" in result ? result.output : [],
  );
  return chunks.map((chunk) => (chunk.type === "chunk" ? chunk.code : "")).join("\n");
}

/** The elements a bundle of an app that imports only `wrappers` registers, by tag. */
async function bundledTags(wrappers: string[]): Promise<string[]> {
  const code = await bundleOf(wrappers);
  return TAGS.filter((tag) => new RegExp(`["'\`]${tag}["'\`]`).test(code));
}

// The wrappers import the element they wrap from `@identgineer/components/custom-elements/idg-*`, one
// module each, and are marked pure, so that an app that imports one pays for that element and for the
// ones it uses itself, not for all sixty-two.
describe("an app that imports one wrapper", () => {
  it("bundles that element and none other, when the element uses no other", async () => {
    expect(await bundledTags(["IdgBadge"])).toEqual(["idg-badge"]);
  }, 60_000);

  it("bundles the elements the element uses, and no more", async () => {
    const tags = await bundledTags(["IdgAlert"]);
    expect(tags).toContain("idg-alert");
    expect(tags.length).toBeLessThan(5);
    expect(tags).not.toContain("idg-badge");
  }, 60_000);

  it("bundles the union of two wrappers, not everything", async () => {
    const tags = await bundledTags(["IdgBadge", "IdgSwitch"]);
    expect(tags).toEqual(expect.arrayContaining(["idg-badge", "idg-switch"]));
    expect(tags.length).toBeLessThan(6);
  }, 60_000);

  it("holds no development warning in a production build", async () => {
    expect(await bundleOf(["IdgInput"], "development")).toContain("explicit prop wins");
    expect(await bundleOf(["IdgInput"])).not.toContain("explicit prop wins");
  }, 60_000);
});
