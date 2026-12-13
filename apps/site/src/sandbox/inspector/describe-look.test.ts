import type { VariationState } from "@identgineer/variations";
import { describe, expect, it } from "vitest";
import { describeLook } from "./describe-look.ts";

const LOOK: VariationState = {
  theme: "ember",
  design: "glass",
  layout: "top-bar",
  ux: "comfortable",
  scheme: "dark",
};

describe("the look in words", () => {
  it("names each axis by the label the registry gives its value, and the scheme", () => {
    expect(describeLook(LOOK)).toBe(
      "theme Ember, design Glass, layout Top bar, UX mode Comfortable, scheme dark",
    );
  });

  it("says the system scheme as the visitor's own setting", () => {
    expect(describeLook({ ...LOOK, scheme: "system" })).toBe(
      "theme Ember, design Glass, layout Top bar, UX mode Comfortable, scheme as the system sets it",
    );
  });

  it("names a value the registry has not by its id, so a look added at run time is still said", () => {
    expect(describeLook({ ...LOOK, theme: "brand-x" as VariationState["theme"] })).toContain(
      "theme brand-x,",
    );
  });
});
