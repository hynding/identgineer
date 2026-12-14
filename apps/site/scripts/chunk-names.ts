import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/**
 * Stencil names each chunk of the client build (`p-<hash>.js`) by a hash of its code as the bundler
 * writes it, and only then transforms it (minifies it, with the minifier Stencil carries, as its
 * configuration and the build command say). A chunk's name is therefore not a hash of the bytes
 * served: the same name could be served with other bytes after a change of that toolchain, which a
 * browser keeping the chunk for a year (`immutable`) would never see. Adding the toolchain to each
 * chunk before it is named puts it in every name, so the name follows everything that makes the
 * bytes: the code, and what transforms it after.
 */
export interface Toolchain {
  /** Stencil's version, which brings its minifier (it has no dependency of its own that runs then). */
  readonly stencilVersion: string;
  /** The text of the Stencil configuration, which sets how chunks are transformed. */
  readonly configuration: string;
  /** The command that builds the site, whose flags (`--prod`) do too. */
  readonly buildCommand: string;
}

export const TOOLCHAIN_PLUGIN_NAME = "toolchain-in-chunk-names";

/** A short digest of the toolchain. */
export function toolchainFingerprint(toolchain: Toolchain): string {
  return createHash("sha256")
    .update(
      JSON.stringify([toolchain.stencilVersion, toolchain.configuration, toolchain.buildCommand]),
    )
    .digest("hex")
    .slice(0, 16);
}

/**
 * A bundler plugin that adds the toolchain's digest to each chunk as a comment when the chunk is
 * written, before it is named; the minifier drops the comment, so no byte is served for it.
 */
export function toolchainInChunkNames(fingerprint: string): {
  readonly name: string;
  readonly renderChunk: (code: string) => { code: string; map: null };
} {
  return {
    name: TOOLCHAIN_PLUGIN_NAME,
    renderChunk: (code) => ({ code: `${code}\n// toolchain ${fingerprint}\n`, map: null }),
  };
}

/** The site's own toolchain, read from its folder. */
export function siteToolchain(site: URL): Toolchain {
  const stencil = JSON.parse(
    readFileSync(new URL("node_modules/@stencil/core/package.json", site), "utf8"),
  ) as { version: string };
  const sitePackage = JSON.parse(readFileSync(new URL("package.json", site), "utf8")) as {
    scripts: Record<string, string>;
  };
  return {
    stencilVersion: stencil.version,
    configuration: readFileSync(new URL("stencil.config.ts", site), "utf8"),
    buildCommand: sitePackage.scripts.build ?? "",
  };
}
