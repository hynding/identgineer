import * as guideModel from "@identgineer/brand/guide-model";
import { describe, expect, it } from "vitest";
import { BRAND_SWATCHES_LABELS } from "../brand-swatches/brand-swatches-labels";
import { contrastText } from "../brand-swatches/brand-swatches-model";
import { SWATCH_GROUPS, SWATCH_PAIRS } from "../brand-swatches/brand-swatches-roles";
import { BRAND_GUIDELINES_LABELS } from "./brand-guidelines-labels";

// The guide on the page and the guide file a person downloads say the same things in the same
// words: both take them from the brand package, and neither keeps a copy.
describe("the words and roles of the on-screen guide", () => {
  it("are the brand package's own, which its guide file uses", () => {
    expect(BRAND_GUIDELINES_LABELS).toBe(guideModel.BRAND_GUIDELINES_LABELS);
    expect(BRAND_SWATCHES_LABELS).toBe(guideModel.BRAND_SWATCHES_LABELS);
    expect(SWATCH_GROUPS).toBe(guideModel.SWATCH_GROUPS);
    expect(SWATCH_PAIRS).toBe(guideModel.SWATCH_PAIRS);
    expect(contrastText).toBe(guideModel.contrastText);
  });
});
