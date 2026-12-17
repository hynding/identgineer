import type { BrandExportGuideOptions } from "./brand-export-types";

function isLanguageTag(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

/**
 * The options the guide is written with. A language that is not a language tag is left out, so the
 * guide is written in its default language rather than not at all: the language is the page's to
 * get right, and a visitor who asked for the guide should still get one. The language is read once,
 * and only as an own property, as the writer reads its options, and the options with it are a copy.
 */
export function guideOptionsToWrite(options: unknown): BrandExportGuideOptions | undefined {
  if (typeof options !== "object" || options === null) return undefined;
  if (!Object.hasOwn(options, "lang")) return options;
  const { lang, ...rest } = options as Record<string, unknown>;
  // The language checked is the one written: a getter is not read a second time by the writer.
  return isLanguageTag(lang) ? { ...rest, lang } : rest;
}
