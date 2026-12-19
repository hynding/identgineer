import { describe, expect, it } from "vitest";
import { domainError, nameError, PROPERTY_TEXT } from "./property-form.ts";

describe("the property form's checks", () => {
  it("asks for a name of 1 to 80 characters, as the CMS counts them, after trimming", () => {
    expect(nameError("")).toBe(PROPERTY_TEXT.nameMissing);
    expect(nameError("   ")).toBe(PROPERTY_TEXT.nameMissing);
    expect(nameError("a".repeat(81))).toBe(PROPERTY_TEXT.nameTooLong);
    expect(nameError("😀".repeat(41))).toBe(PROPERTY_TEXT.nameTooLong);
    expect(nameError(`  ${"a".repeat(80)}  `)).toBeUndefined();
    expect(nameError("😀".repeat(40))).toBeUndefined();
  });

  it("asks for a name with a visible character, as the CMS does", () => {
    for (const name of [
      "\u200b",
      "\u200b\u200c\u200d",
      "\u2060\u00ad",
      "\u3164",
      "\u2800",
      "\u{e0020}",
    ]) {
      expect(nameError(name), JSON.stringify(name)).toBe(PROPERTY_TEXT.nameMissing);
    }
    expect(nameError("a\u200b")).toBeUndefined();
  });

  it("asks for a host name alone, in lower case, as the model's pattern takes it", () => {
    for (const domain of [
      "",
      "https://shop.example.com",
      "shop.example.com/",
      "Shop.example.com",
      "localhost",
      "shop..example.com",
      "-shop.example.com",
      `${"a".repeat(64)}.com`,
      `${`${"a".repeat(63)}.`.repeat(4)}com`,
    ]) {
      expect(domainError(domain), domain).toBe(PROPERTY_TEXT.domainInvalid);
    }
    for (const domain of ["shop.example.com", "a.co", "xn--bcher-kva.example"]) {
      expect(domainError(domain), domain).toBeUndefined();
    }
  });

  it("trims the domain's surrounding space before checking it", () => {
    expect(domainError("  shop.example.com ")).toBeUndefined();
  });
});
