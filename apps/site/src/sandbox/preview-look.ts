import { REGISTRY, type VariationState } from "@identgineer/variations";
import { VARIATION_KEYS } from "./variation-root.ts";

/*
 * What the variation bar sets for the preview, apart from the page: a variation (each axis and the
 * scheme either left to follow the page, or one value of the registry) and a width. Both are part
 * of the sandbox's state, so a link shares them, and both are untrusted wherever they are read.
 */

/** The narrowest and the widest preview, in CSS pixels. */
export const WIDTH_MIN = 240;
export const WIDTH_MAX = 2560;

/** The widths the bar offers by name: a phone, a larger phone, a tablet, a laptop and a desktop. */
export const PRESET_WIDTHS: readonly number[] = [320, 390, 768, 1024, 1280];

/** The axes and the scheme the preview sets itself; one left out follows the page. */
export type PreviewVariation = Readonly<Partial<VariationState>>;

export function isWidth(value: unknown): value is number {
  return (
    Number.isInteger(value) && (value as number) >= WIDTH_MIN && (value as number) <= WIDTH_MAX
  );
}

/**
 * A width read from text, only as the address writes it (digits alone, none of them a leading
 * zero): any other spelling of the same number would not be written back as it was read.
 */
export function parseWidth(text: string): number | undefined {
  const width = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  return isWidth(width) && String(width) === text ? width : undefined;
}

/** The values the registry has for an axis or the scheme. */
function valuesOf(key: (typeof VARIATION_KEYS)[number]): readonly string[] {
  return key === "scheme"
    ? REGISTRY.scheme.ids
    : REGISTRY[key].variations.map((variation) => variation.id);
}

export function isVariationValue(key: (typeof VARIATION_KEYS)[number], value: unknown): boolean {
  return typeof value === "string" && valuesOf(key).includes(value);
}

/**
 * A preview variation as untrusted data: an object whose every own name is an axis or the scheme
 * and whose every value is one the registry has for it, in the registry's order; anything else
 * refuses the whole. What the object inherits is never read.
 */
export function checkVariation(input: unknown): PreviewVariation | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const names = Object.keys(input);
  if (!names.every((name) => (VARIATION_KEYS as readonly string[]).includes(name)))
    return undefined;
  const checked: Partial<Record<(typeof VARIATION_KEYS)[number], string>> = {};
  for (const key of VARIATION_KEYS) {
    if (!names.includes(key)) continue;
    const value: unknown = (input as Record<string, unknown>)[key];
    if (!isVariationValue(key, value)) return undefined;
    checked[key] = value as string;
  }
  return checked as PreviewVariation;
}

/** One of the bar's choices: an axis or the scheme with the values the registry has for it. */
export interface VariationChoice {
  readonly key: (typeof VARIATION_KEYS)[number];
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

/** The schemes with the default first, as the site's own control lists them, the rest as the registry. */
function schemeIds(): readonly string[] {
  const { defaultId, ids } = REGISTRY.scheme;
  return [defaultId, ...ids.filter((id) => id !== defaultId)];
}

/**
 * The bar's choices, made from the registry, so a value added to it is in the bar. The labels say
 * "Preview" so that they are not those of the site's own Appearance control on the same page.
 */
export function variationChoices(): readonly VariationChoice[] {
  return VARIATION_KEYS.map((key) => ({
    key,
    label: `Preview ${key === "ux" ? "UX mode" : key}`,
    options:
      key === "scheme"
        ? schemeIds().map((id) => ({
            value: id,
            label: `${id.charAt(0).toUpperCase()}${id.slice(1)}`,
          }))
        : REGISTRY[key].variations.map(({ id, label }) => ({ value: id, label })),
  }));
}

/** The variation the preview is drawn in: the page's, with each axis the preview sets. */
export function shownVariation(
  page: VariationState,
  preview: PreviewVariation | undefined,
): VariationState {
  return { ...page, ...preview };
}
