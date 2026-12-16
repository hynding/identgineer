import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COLOR_ROLES } from "./brand-theme-document.ts";
import * as guideModel from "./guide-model-entry.ts";
import { runtimeImports } from "./runtime-imports.ts";

const SOURCE = fileURLToPath(new URL(".", import.meta.url));

describe("the guide model entry", () => {
  it("exports the words and the colour roles of a brand guide, and nothing else", () => {
    expect(Object.keys(guideModel).sort()).toEqual([
      "BRAND_GUIDELINES_LABELS",
      "BRAND_GUIDE_FILE_LABELS",
      "BRAND_SWATCHES_LABELS",
      "SWATCH_GROUPS",
      "SWATCH_PAIRS",
      "contrastText",
    ]);
  });

  it("loads no package and nothing but plain data, so a browser bundle takes words and roles alone", () => {
    const { files, packages } = runtimeImports(resolve(SOURCE, "guide-model-entry.ts"));
    expect([...packages]).toEqual([]);
    expect([...files].map((file) => file.slice(SOURCE.length)).sort()).toEqual([
      "guide-file-labels.ts",
      "guide-labels.ts",
      "guide-model-entry.ts",
      "guide-swatches.ts",
    ]);
  });

  it("groups every colour role of a generated theme exactly once", () => {
    const grouped = guideModel.SWATCH_GROUPS.flatMap((group) => group.roles);
    expect([...grouped].sort()).toEqual([...COLOR_ROLES].sort());
  });

  it("pairs only roles a theme has, each at a WCAG AA level", () => {
    for (const pair of guideModel.SWATCH_PAIRS) {
      expect(COLOR_ROLES).toContain(pair.foreground);
      expect(COLOR_ROLES).toContain(pair.background);
      expect([3, 4.5]).toContain(pair.minimum);
    }
  });

  it("writes a contrast ratio rounded down, so a ratio below a level never reads as the level", () => {
    const format = (value: number) => String(value);
    expect(guideModel.contrastText(4.496, format)).toBe("4.49");
    expect(guideModel.contrastText(4.5, format)).toBe("4.5");
    expect(guideModel.contrastText(21, format)).toBe("21");
  });

  it("has a non-empty default for every word, the file's own included", () => {
    for (const labels of [
      guideModel.BRAND_GUIDELINES_LABELS,
      guideModel.BRAND_SWATCHES_LABELS,
      guideModel.BRAND_GUIDE_FILE_LABELS,
    ]) {
      for (const value of Object.values(labels)) {
        expect(typeof value === "string" && value.trim() !== "").toBe(true);
      }
    }
  });
});
