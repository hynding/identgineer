import type { BrandTheme } from "@identgineer/brand";
import { emitBrandTheme } from "@identgineer/brand/emit";
import { ownValue } from "../../utils/own-value";

export interface EmittedTheme {
  readonly css: string;
  readonly tokens: string;
  /** The id both texts are scoped to, which the emitters checked against the kit. */
  readonly id: string;
  /**
   * The copy of the theme both texts were written from, which the brand guide is written from
   * too, or nothing where the theme could not be copied.
   */
  readonly source?: BrandTheme;
}

/**
 * The stylesheet and the token source of a theme, written by the brand package's own emitters, or
 * nothing when it cannot: they regenerate the theme from its kit, which they validate, and refuse
 * one whose id, document or radii differ, so a theme altered after it was generated, one that is not
 * a theme and one whose reads throw all give nothing here.
 *
 * Each of the theme's four fields is read once into a structured copy (so every getter in it is read
 * once and none again), which `emitBrandTheme` regenerates once and writes both texts from, and
 * which the guide is written from later, so neither a getter on the theme nor one nested in its kit
 * or its document can give a stylesheet of one theme and tokens or a guide of another. A field that
 * cannot be copied (a proxy, a function in it) is passed as it is, and then the two texts are all
 * there is: no guide is offered. The cast is only to hand it the value; it, and not the type,
 * decides whether it is a theme.
 */
export function emitTheme(theme: unknown): EmittedTheme | undefined {
  try {
    if (typeof theme !== "object" || theme === null) return undefined;
    const fields = (["id", "kit", "document", "radius"] as const).map(
      (key) => [key, copied(ownValue(theme, key))] as const,
    );
    const read = Object.fromEntries(fields.map(([key, field]) => [key, field.value]));
    const emitted = emitBrandTheme(read as unknown as BrandTheme);
    return fields.every(([, field]) => field.copy)
      ? { ...emitted, source: read as unknown as BrandTheme }
      : emitted;
  } catch {
    return undefined;
  }
}

/** A structured copy of a value, or the value itself where it cannot be copied. */
function copied(value: unknown): { readonly value: unknown; readonly copy: boolean } {
  try {
    return { value: structuredClone(value), copy: true };
  } catch {
    return { value, copy: false };
  }
}

/** Why a theme that gave no files gave none: it names no kit to emit from, or it fails the kit's. */
export function emitFailure(theme: unknown): "no-kit" | "altered" {
  const kit = ownValue(theme, "kit");
  return typeof kit === "object" && kit !== null ? "altered" : "no-kit";
}
