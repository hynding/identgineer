// The words only the brand guide file has, which only its writer loads.

/**
 * The words only the guide file has: a page that shows the guide has a title of its own, draws the
 * clear space and the table headers it needs, and does not repeat the rules for using the logo and
 * the colours. Override any of them through `emitBrandGuide`'s `labels`.
 */
export interface BrandGuideFileLabels {
  /** The document's title: the brand's `{name}`. */
  readonly title: string;
  /** Under the name: what the file is. */
  readonly about: string;
  /** How much room the logo and mark keep, which the dashed frame around each shows. */
  readonly clearSpace: string;
  /** Said where the kit has no mark, which the file does not draw in its place. */
  readonly noMarkFile: string;
  /** The colour tables: the caption, with the `{scheme}` heading, and the three column headers. */
  readonly coloursCaption: string;
  readonly roleColumn: string;
  readonly valueColumn: string;
  readonly contrastColumn: string;
  /** In the contrast column of a role that is held to no pair as the foreground. */
  readonly noPair: string;
  readonly typeSpecimenCaption: string;
  readonly doHeading: string;
  readonly doNotHeading: string;
  readonly doUseAsSupplied: string;
  readonly doKeepClearSpace: string;
  readonly doUsePairs: string;
  readonly doNotRedraw: string;
  readonly doNotCrowd: string;
  readonly doNotFailingPairs: string;
  /** The heading over the do and do not lists. */
  readonly rulesHeading: string;
}

export const BRAND_GUIDE_FILE_LABELS: BrandGuideFileLabels = {
  title: "{name} brand guide",
  about:
    "A one-page guide to the brand: its logo, colours, type, corners and tone. It runs no script and loads nothing.",
  clearSpace:
    "Keep clear space around the logo and the mark, as the dashed frame shows: at least half the height of the logo on every side.",
  noMarkFile: "This kit has no mark.",
  coloursCaption: "{scheme} scheme colours",
  roleColumn: "Role",
  valueColumn: "Value",
  contrastColumn: "Contrast",
  noPair: "Not checked as a foreground.",
  typeSpecimenCaption: "Type specimen",
  rulesHeading: "Do and do not",
  doHeading: "Do",
  doNotHeading: "Do not",
  doUseAsSupplied: "Use the logo and the mark as supplied, on the backings shown here.",
  doKeepClearSpace: "Keep the clear space around them free of text and other shapes.",
  doUsePairs: "Set text and controls only in the colour pairs listed as passing.",
  doNotRedraw: "Do not stretch, recolour, rotate or redraw the logo or the mark.",
  doNotCrowd: "Do not place the logo on a busy picture or a colour not shown here.",
  doNotFailingPairs: "Do not set text in a pair below its contrast level.",
};
