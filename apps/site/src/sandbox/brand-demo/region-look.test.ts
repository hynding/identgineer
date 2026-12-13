import { REGISTRY } from "@identgineer/variations";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_REGION_LOOK,
  REGION_CONTROLS,
  lookAttributes,
  withChoice,
  type RegionLook,
} from "./region-look.ts";

describe("the look of the preview region", () => {
  it("starts in the registry's own design, layout and UX mode, in the light scheme", () => {
    expect(DEFAULT_REGION_LOOK).toEqual({
      design: REGISTRY.design.defaultId,
      layout: REGISTRY.layout.defaultId,
      ux: REGISTRY.ux.defaultId,
      scheme: "light",
    });
  });

  it("is written as the registry's own attributes of the region, the scheme always explicit", () => {
    expect(lookAttributes(DEFAULT_REGION_LOOK)).toEqual({
      [REGISTRY.design.attribute]: REGISTRY.design.defaultId,
      [REGISTRY.layout.attribute]: REGISTRY.layout.defaultId,
      [REGISTRY.ux.attribute]: REGISTRY.ux.defaultId,
      "data-scheme": "light",
    });
    expect(lookAttributes({ ...DEFAULT_REGION_LOOK, scheme: "dark" })["data-scheme"]).toBe("dark");
  });

  it("offers every value the registry has for design, layout and UX mode, and the two schemes", () => {
    expect(REGION_CONTROLS.map((control) => control.key)).toEqual([
      "design",
      "layout",
      "ux",
      "scheme",
    ]);
    const values = (key: string) =>
      REGION_CONTROLS.find((control) => control.key === key)?.options.map(
        (option) => option.value,
      );
    expect(values("design")).toEqual(REGISTRY.design.variations.map(({ id }) => id));
    expect(values("layout")).toEqual(REGISTRY.layout.variations.map(({ id }) => id));
    expect(values("ux")).toEqual(REGISTRY.ux.variations.map(({ id }) => id));
    expect(values("scheme")).toEqual(["light", "dark"]);
  });

  it("names its controls as the preview's, so that they are not the site's own appearance controls", () => {
    expect(REGION_CONTROLS.map((control) => control.label)).toEqual([
      "Design of the preview",
      "Layout of the preview",
      "UX mode of the preview",
      "Colour scheme of the preview",
    ]);
  });

  it("takes a choice only as a value the registry has for that control", () => {
    const next = withChoice(DEFAULT_REGION_LOOK, "design", "glass");
    expect(next).toEqual({ ...DEFAULT_REGION_LOOK, design: "glass" });
    const hostile: unknown[] = ["", "nope", "constructor", "__proto__", "<b>", 3, null, undefined];
    for (const key of ["design", "layout", "ux", "scheme"] as const) {
      for (const value of hostile) {
        expect(withChoice(DEFAULT_REGION_LOOK, key, value)).toBeUndefined();
      }
    }
    // The scheme of the registry that follows the visitor's system is not one the region offers.
    expect(withChoice(DEFAULT_REGION_LOOK, "scheme", "system")).toBeUndefined();
    expect(withChoice(DEFAULT_REGION_LOOK, "theme" as never, "aurora")).toBeUndefined();
  });

  it("does not change the look it was given", () => {
    const before: RegionLook = { ...DEFAULT_REGION_LOOK };
    withChoice(before, "ux", REGISTRY.ux.variations[1]?.id);
    expect(before).toEqual(DEFAULT_REGION_LOOK);
  });
});
