import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import {
  TOOLCHAIN_PLUGIN_NAME,
  siteToolchain,
  toolchainFingerprint,
  toolchainInChunkNames,
} from "./chunk-names";

const TOOLCHAIN = {
  stencilVersion: "4.45.5",
  configuration: "export const config = {};",
  buildCommand: "stencil build --prod",
};

describe("the toolchain in the chunks' names", () => {
  it("is a short digest of what transforms a chunk after it is named", () => {
    expect(toolchainFingerprint(TOOLCHAIN)).toMatch(/^[0-9a-f]{16}$/);
    expect(toolchainFingerprint({ ...TOOLCHAIN })).toBe(toolchainFingerprint(TOOLCHAIN));
  });

  it.each([
    ["Stencil's version, which brings its minifier", { stencilVersion: "4.45.6" }],
    ["the Stencil configuration", { configuration: "export const config = { minifyJs: false };" }],
    ["the build command", { buildCommand: "stencil build --prod --debug" }],
  ])("changes with %s", (_, change) => {
    expect(toolchainFingerprint({ ...TOOLCHAIN, ...change })).not.toBe(
      toolchainFingerprint(TOOLCHAIN),
    );
  });

  it("is added to each chunk before it is named, as a comment the minifier drops", () => {
    const plugin = toolchainInChunkNames("0123456789abcdef");
    expect(plugin.name).toBe(TOOLCHAIN_PLUGIN_NAME);
    expect(plugin.renderChunk("export const a = 1;\n")).toEqual({
      code: "export const a = 1;\n\n// toolchain 0123456789abcdef\n",
      map: null,
    });
  });

  it("reads the site's own toolchain: its Stencil, its configuration and its build command", () => {
    const toolchain = siteToolchain(new URL("..", import.meta.url));
    expect(toolchain.stencilVersion).toBe("4.45.5");
    expect(toolchain.configuration).toContain("export const config: Config = {");
    expect(toolchain.buildCommand).toBe("stencil build --prod && node scripts/prerender.ts");
  });

  it("is a plugin of the site's build, after every other", async () => {
    // Stencil reads its configuration in the site's folder, where the configuration finds the rest.
    const before = process.cwd();
    process.chdir(fileURLToPath(new URL("..", import.meta.url)));
    try {
      const { config } = await import("../stencil.config");
      // Stencil types its plugins loosely; each is a bundler plugin, with a name.
      const after = (config.rollupPlugins?.after ?? []) as readonly { name: string }[];
      expect(after.map((plugin) => plugin.name)).toEqual([TOOLCHAIN_PLUGIN_NAME]);
    } finally {
      process.chdir(before);
    }
  });
});
