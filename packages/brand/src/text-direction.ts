// The guide file stands alone, so nothing around it gives it a direction: it states its own, from
// its language. The direction comes from this table and not from the runtime's locale data, which
// not every browser exposes and which may differ between versions, so the same language always
// gives the same file. A script subtag decides first; without one, the language's usual script.

/** The scripts written right to left (ISO 15924 codes, as a canonical tag writes them). */
const RIGHT_TO_LEFT_SCRIPTS: ReadonlySet<string> = new Set([
  "Adlm",
  "Arab",
  "Aran",
  "Hebr",
  "Mand",
  "Mend",
  "Nkoo",
  "Rohg",
  "Samr",
  "Syrc",
  "Thaa",
  "Yezi",
]);

/** The languages whose usual script is one of those, when the tag names no script. */
const RIGHT_TO_LEFT_LANGUAGES: ReadonlySet<string> = new Set([
  "ar",
  "arc",
  "azb",
  "bal",
  "bqi",
  "ckb",
  "dv",
  "fa",
  "glk",
  "he",
  "iw",
  "khw",
  "ks",
  "lrc",
  "mzn",
  "nqo",
  "ps",
  "sd",
  "skr",
  "syr",
  "ug",
  "ur",
  "yi",
]);

const SCRIPT = /^[A-Z][a-z]{3}$/;

/** The direction a canonical language tag is written in. */
export function textDirectionOf(tag: string): "ltr" | "rtl" {
  const [language = "", second = ""] = tag.split("-");
  if (SCRIPT.test(second)) return RIGHT_TO_LEFT_SCRIPTS.has(second) ? "rtl" : "ltr";
  return RIGHT_TO_LEFT_LANGUAGES.has(language.toLowerCase()) ? "rtl" : "ltr";
}
