// The words of a brand guide, in one place: `idg-brand-guidelines` and `idg-brand-swatches` draw
// the guide on a page with them, and `emitBrandGuide` writes the guide file with them, so the two
// say the same things in the same words and a translation of one is a translation of the other.
// Plain data: the guide model entry loads nothing else.

/**
 * The words of idg-brand-guidelines and of the guide file. Override any of them through `labels`; the placeholders in
 * braces are filled in where a default has them. The words of the colour swatches the guide holds
 * are those of `swatchLabels`.
 */
export interface BrandGuidelinesLabels {
  /** The accessible name of the whole, when `label` is not set. */
  readonly name: string;
  readonly light: string;
  readonly dark: string;
  /** The scheme as it reads inside a sentence: `light` and `dark`, in the words of the language. */
  readonly sentenceLight: string;
  readonly sentenceDark: string;

  readonly logoHeading: string;
  readonly logo: string;
  readonly mark: string;
  /** What a logo is judged on, written after "on a": `{backing}` of `logoOn`. */
  readonly lightBacking: string;
  readonly darkBacking: string;
  /** The caption of one logo or mark on one backing: the `{asset}` and the `{backing}`. */
  readonly logoOn: string;
  readonly noLogo: string;
  readonly noMark: string;

  readonly coloursHeading: string;
  readonly madeFrom: string;
  readonly primary: string;
  readonly secondary: string;
  readonly neutralTint: string;
  /** The accessible name of the swatches: the brand's `{name}`. */
  readonly swatchesName: string;

  readonly gradientHeading: string;
  /** One stop of a gradient: its `{colour}` and its `{percent}` along the bar. */
  readonly gradientStop: string;

  readonly typographyHeading: string;
  readonly pairing: string;
  readonly headingFace: string;
  readonly bodyFace: string;
  /** The weight, line height and letter spacing of a face, as `{weight}`, `{lineHeight}`, `{letterSpacing}`. */
  readonly weight: string;
  readonly lineHeight: string;
  readonly letterSpacing: string;
  readonly headingSample: string;
  readonly bodySample: string;
  readonly fontNote: string;

  readonly cornersHeading: string;
  readonly cornersSharp: string;
  readonly cornersSoft: string;
  readonly cornersRound: string;
  readonly radiusSm: string;
  readonly radiusMd: string;
  readonly radiusLg: string;
  readonly radiusPill: string;
  /** One sample: the radius's `{name}` and its `{value}`. */
  readonly radius: string;

  readonly toneHeading: string;
  readonly toneCalm: string;
  readonly toneBalanced: string;
  readonly toneVivid: string;

  readonly notesHeading: string;
  readonly notesSubheading: string;
  readonly adjustmentsSubheading: string;
  /** A status colour close to the accent: the `{scheme}`, the `{role}`, the `{distance}`. */
  readonly noteStatusNearAccent: string;
  /** An accent close to the page: the `{scheme}`, the `{ratio}` against `{against}`. */
  readonly noteAccentBlends: string;
  /** A colour that was moved: `{scheme}`, `{role}`, `{origin}`, `{requested}`, `{used}`, `{minimum}`, `{against}`, `{before}`, `{after}`. */
  readonly adjustment: string;
  readonly originPrimary: string;
  readonly originSecondary: string;
  readonly originGenerated: string;
  readonly more: string;
  readonly nothingMoved: string;

  readonly empty: string;
}

export const BRAND_GUIDELINES_LABELS: BrandGuidelinesLabels = {
  name: "Brand guidelines",
  light: "Light",
  dark: "Dark",
  sentenceLight: "light",
  sentenceDark: "dark",

  logoHeading: "Logo and mark",
  logo: "Logo",
  mark: "Mark",
  lightBacking: "light background",
  darkBacking: "dark background",
  logoOn: "{asset} on a {backing}",
  noLogo: "This kit has no logo, so its name stands in for it as a wordmark.",
  noMark: "This kit has no mark, so the first letters of its name stand in for it.",

  coloursHeading: "Colours",
  madeFrom: "Made from",
  primary: "Primary",
  secondary: "Secondary",
  neutralTint: "Neutral tint",
  swatchesName: "{name} colours",

  gradientHeading: "Gradient",
  gradientStop: "{colour} at {percent}%",

  typographyHeading: "Typography",
  pairing: "Font pairing",
  headingFace: "Headings",
  bodyFace: "Body text",
  weight: "weight {weight}",
  lineHeight: "line height {lineHeight}",
  letterSpacing: "letter spacing {letterSpacing}",
  headingSample: "Every detail says who you are",
  bodySample:
    "The quick brown fox jumps over the lazy dog. Body text carries most of what a reader meets.",
  fontNote:
    "Shown in the fonts this page has loaded, and the next in the stack where one is missing. Nothing is fetched.",

  cornersHeading: "Corners",
  cornersSharp: "Sharp corners",
  cornersSoft: "Soft corners",
  cornersRound: "Round corners",
  radiusSm: "Small",
  radiusMd: "Medium",
  radiusLg: "Large",
  radiusPill: "Pill",
  radius: "{name}: {value}",

  toneHeading: "Tone",
  toneCalm: "Calm: quiet colour and gentle contrast.",
  toneBalanced: "Balanced: colour and contrast in measure.",
  toneVivid: "Vivid: strong colour and punchy contrast.",

  notesHeading: "Notes and adjustments",
  notesSubheading: "Worth knowing",
  adjustmentsSubheading: "Colours moved to meet a contrast level",
  noteStatusNearAccent:
    "In the {scheme} scheme the {role} colour is close to the accent (a distance of {distance}), so a primary and a {role} button can look alike.",
  noteAccentBlends:
    "In the {scheme} scheme the accent is {ratio}:1 against {against}, close to the page, so a primary action reads by its edge alone.",
  adjustment:
    "In the {scheme} scheme {role} moved from {requested} to {used} ({origin}) to reach {minimum}:1 against {against}: it was {before}:1 and is now {after}:1.",
  originPrimary: "from your primary colour",
  originSecondary: "from your secondary colour",
  originGenerated: "a generated colour",
  more: "And {count} more.",
  nothingMoved: "The generator moved no colour and has nothing to flag.",

  empty: "Nothing to show.",
};

/**
 * The words of idg-brand-swatches, and of the colour tables of the guide file. Override any of them through `labels`; the placeholders in
 * braces are filled in where a default has them.
 */
export interface BrandSwatchesLabels {
  /** The accessible name of the whole, when `label` is not set. */
  readonly name: string;
  readonly light: string;
  readonly dark: string;
  readonly groupPage: string;
  readonly groupText: string;
  readonly groupAccent: string;
  readonly groupStatus: string;
  /** One contrast pair: `{ratio}` and the role of the `{background}`. */
  readonly pair: string;
  /** Said of a pair that meets its level: `{minimum}` is the ratio it needs. */
  readonly passes: string;
  /** Said of a pair below its level. */
  readonly fails: string;
  readonly empty: string;
}

export const BRAND_SWATCHES_LABELS: BrandSwatchesLabels = {
  name: "Brand colours",
  light: "Light",
  dark: "Dark",
  groupPage: "Page",
  groupText: "Text",
  groupAccent: "Accent",
  groupStatus: "Status",
  pair: "{ratio}:1 on {background}",
  passes: "passes {minimum}:1",
  fails: "needs {minimum}:1",
  empty: "No colours to show.",
};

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
  noPair: "Not used as text or as a control on its own.",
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
