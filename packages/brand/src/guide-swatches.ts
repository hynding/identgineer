// The colour roles a brand guide shows, the pairs it holds them to and the words it lists them in,
// in one place: the swatches on a page and the colour tables of the guide file list the same roles
// and the same pairs in the same words. Plain data, in one module, so the page's swatches and the
// file's writer share it as one piece.

export type SwatchGroupId = "page" | "text" | "accent" | "status";

export interface SwatchGroupDefinition {
  readonly id: SwatchGroupId;
  /** Colour roles, as the brand package's theme names them. */
  readonly roles: readonly string[];
}

const STATUSES = ["success", "warning", "danger", "info"] as const;

/**
 * The colour roles of a generated theme, in the order a reader looks for them. The roles shown
 * are these and nothing a theme brings with it, so a name never comes from the data.
 */
export const SWATCH_GROUPS: readonly SwatchGroupDefinition[] = [
  {
    id: "page",
    roles: ["bg", "bg-subtle", "surface", "surface-raised", "border", "border-strong"],
  },
  { id: "text", roles: ["text", "text-muted", "link", "focus-ring"] },
  {
    id: "accent",
    roles: [
      "accent",
      "on-accent",
      "accent-hover",
      "accent-subtle",
      "on-accent-subtle",
      "accent-indicator",
      "on-accent-indicator",
      "accent-border",
    ],
  },
  {
    id: "status",
    roles: STATUSES.flatMap((status) => [
      status,
      `on-${status}`,
      `${status}-subtle`,
      `on-${status}-subtle`,
    ]),
  },
];

export interface SwatchPairDefinition {
  readonly foreground: string;
  readonly background: string;
  /** WCAG 2.2 AA: 4.5 for text, 3 for the parts of the interface that are not text. */
  readonly minimum: 4.5 | 3;
}

const text = (foreground: string, background: string): SwatchPairDefinition => ({
  foreground,
  background,
  minimum: 4.5,
});
const nonText = (foreground: string, background: string): SwatchPairDefinition => ({
  foreground,
  background,
  minimum: 3,
});

const PAGE_BACKGROUNDS = ["bg", "bg-subtle", "surface", "surface-raised"] as const;

/**
 * The foreground and background pairs a theme is held to, each with its WCAG level: every pair the
 * tokens package requires of a theme, and the others the brand package's generator meets for the
 * text and the accent. A pair is shown on the swatch of its foreground.
 */
export const SWATCH_PAIRS: readonly SwatchPairDefinition[] = [
  ...[...PAGE_BACKGROUNDS, "accent-subtle"].map((background) => text("text", background)),
  ...PAGE_BACKGROUNDS.map((background) => text("text-muted", background)),
  ...PAGE_BACKGROUNDS.map((background) => text("link", background)),
  text("on-accent", "accent"),
  text("on-accent", "accent-hover"),
  text("on-accent-subtle", "accent-subtle"),
  text("on-accent-indicator", "accent-indicator"),
  ...STATUSES.flatMap((status) => [
    text(`on-${status}`, status),
    text(`on-${status}-subtle`, `${status}-subtle`),
  ]),
  nonText("focus-ring", "bg"),
  nonText("border-strong", "bg"),
  ...PAGE_BACKGROUNDS.flatMap((background) => [
    nonText("accent-indicator", background),
    nonText("accent-border", background),
  ]),
  nonText("accent-indicator", "accent-subtle"),
];

/**
 * A contrast ratio as text, rounded down to two decimals: a ratio of 4.496 must not read as the
 * 4.5 it is below.
 */
export function contrastText(ratio: number, format: (value: number) => string): string {
  return format(Math.floor(ratio * 100) / 100);
}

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
