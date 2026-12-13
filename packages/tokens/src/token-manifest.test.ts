import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderTokenManifest } from "../scripts/render-token-manifest.ts";
import { TOKEN_MANIFEST } from "./generated/token-manifest.ts";
import { SHARED_TOKENS, TOKEN_NAMES } from "./token-names.ts";

const CHECKED_IN = readFileSync(new URL("./generated/token-manifest.ts", import.meta.url), "utf8");

describe("the checked-in token manifest", () => {
  it("is byte for byte what the generator produces from the token sources", async () => {
    expect(CHECKED_IN).toBe(await renderTokenManifest());
  });

  it("says in its header that it is generated, and by what", () => {
    expect(CHECKED_IN.split("\n").slice(0, 3).join("\n")).toMatch(/generated.*do not edit/is);
    expect(CHECKED_IN).toContain("pnpm --filter @identgineer/tokens generate");
  });

  it("lists every custom property the package defines, once, and no other", () => {
    const listed = TOKEN_MANIFEST.flatMap((group) => group.tokens.map((token) => token.name));
    expect([...listed].sort()).toEqual([...TOKEN_NAMES].sort());
  });

  it("groups each token under the root of its path, as the sources group them", () => {
    for (const group of TOKEN_MANIFEST) {
      for (const token of group.tokens) {
        expect(token.name.startsWith(`--idg-${group.id}-`), `${token.name} in ${group.id}`).toBe(
          true,
        );
      }
    }
    expect(new Set(TOKEN_MANIFEST.map((group) => group.id)).size).toBe(TOKEN_MANIFEST.length);
  });

  it("gives each token the type its source declares", () => {
    const typeOf = new Map(
      SHARED_TOKENS.map((token) => [`--idg-${token.path.replaceAll(".", "-")}`, token.type]),
    );
    for (const group of TOKEN_MANIFEST) {
      for (const token of group.tokens) expect(token.type, token.name).toBe(typeOf.get(token.name));
    }
  });

  it("keeps the order the package emits within a group, and gives each group a label", () => {
    for (const group of TOKEN_MANIFEST) {
      const emitted = TOKEN_NAMES.filter((name) => name.startsWith(`--idg-${group.id}-`));
      expect(group.tokens.map((token) => token.name)).toEqual(emitted);
      expect(group.label).not.toBe("");
    }
  });

  it("says of a token that is a colour, a shadow or a gradient that it is, by what the source declares and not by its name alone", () => {
    const kinds: Record<string, string | undefined> = {};
    for (const group of TOKEN_MANIFEST) {
      for (const token of group.tokens)
        kinds[token.name] = "kind" in token ? token.kind : undefined;
    }
    const typeOf = new Map(
      SHARED_TOKENS.map((token) => [`--idg-${token.path.replaceAll(".", "-")}`, token.type]),
    );
    for (const [name, type] of typeOf) {
      const expected =
        type === "color"
          ? "colour"
          : type === "shadow"
            ? "shadow"
            : type === "gradient"
              ? "gradient"
              : undefined;
      // Four tokens of type string hold a single colour each, in every design that sets them.
      const colourStrings = [
        "--idg-border-color",
        "--idg-border-control-color",
        "--idg-surface-background",
        "--idg-surface-border-color",
      ];
      expect(kinds[name], name).toBe(colourStrings.includes(name) ? "colour" : expected);
    }
    expect(Object.values(kinds).filter((kind) => kind === "colour")).toHaveLength(35 + 4);
    expect(Object.values(kinds).filter((kind) => kind === "shadow")).toHaveLength(3);
    expect(Object.values(kinds).filter((kind) => kind === "gradient")).toHaveLength(1);
  });
});
