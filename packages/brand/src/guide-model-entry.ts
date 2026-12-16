// What a page needs to show a brand guide in the same words and with the same colour roles as the
// guide file, as an entry of its own: plain data, and the one rounding of a contrast ratio. The
// guide entry loads the generator and the emitters, which a page that draws a guide from data it is
// given does not need. `guide-model-entry.test.ts` holds that this graph loads nothing else.
export { BRAND_GUIDE_FILE_LABELS } from "./guide-file-labels.ts";
export type { BrandGuideFileLabels } from "./guide-file-labels.ts";
export { BRAND_GUIDELINES_LABELS } from "./guide-labels.ts";
export type { BrandGuidelinesLabels } from "./guide-labels.ts";
export {
  BRAND_SWATCHES_LABELS,
  contrastText,
  SWATCH_GROUPS,
  SWATCH_PAIRS,
} from "./guide-swatches.ts";
export type {
  BrandSwatchesLabels,
  SwatchGroupDefinition,
  SwatchGroupId,
  SwatchPairDefinition,
} from "./guide-swatches.ts";
