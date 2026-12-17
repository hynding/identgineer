import { describe, expect, it } from "vitest";
import { textDirectionOf } from "./text-direction.ts";

// Canonical tags, as the guide's language option is once read.
const RIGHT_TO_LEFT = [
  "ar",
  "ar-EG",
  "he",
  "he-IL",
  "fa",
  "fa-AF",
  "ur",
  "yi",
  "ps",
  "sd",
  "ug",
  "dv",
  "ckb",
  "syr",
  "az-Arab",
  "pa-Arab",
  "uz-Arab",
  "ms-Arab",
  "ku-Arab",
  "ff-Adlm",
  "nqo",
];

const LEFT_TO_RIGHT = [
  "en",
  "en-GB",
  "fr",
  "de-CH",
  "ja",
  "zh-Hant-TW",
  "ru",
  "hi",
  "th",
  "az",
  "az-Latn",
  "uz-Latn",
  "ku",
  "ff",
  "sr-Cyrl",
  "ar-Latn",
  "he-Latn",
  "und",
];

/** The direction the runtime's own locale data gives a tag, where it has any. */
function intlDirection(tag: string): string | undefined {
  const locale = new Intl.Locale(tag) as Intl.Locale & {
    readonly textInfo?: { readonly direction?: string };
    getTextInfo?: () => { readonly direction?: string };
  };
  return locale.getTextInfo?.().direction ?? locale.textInfo?.direction;
}

describe("textDirectionOf", () => {
  it.each(RIGHT_TO_LEFT)("writes %s right to left", (tag) => {
    expect(textDirectionOf(tag)).toBe("rtl");
  });

  it.each(LEFT_TO_RIGHT)("writes %s left to right", (tag) => {
    expect(textDirectionOf(tag)).toBe("ltr");
  });

  it("goes by the script subtag before the language", () => {
    expect(textDirectionOf("ar-Latn-EG")).toBe("ltr");
    expect(textDirectionOf("en-Arab")).toBe("rtl");
    expect(textDirectionOf("en-Hebr-US")).toBe("rtl");
  });

  // The table is the guide's own, so the file does not depend on the locale data of the runtime it
  // was written in; where the runtime has that data, the two agree.
  it.each([...RIGHT_TO_LEFT, ...LEFT_TO_RIGHT].filter((tag) => intlDirection(tag) !== undefined))(
    "agrees with the runtime's locale data for %s",
    (tag) => {
      expect(textDirectionOf(tag)).toBe(intlDirection(tag));
    },
  );
});
