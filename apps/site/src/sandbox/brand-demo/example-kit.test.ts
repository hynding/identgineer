import { generateBrandTheme, isSanitisedSvgLogo } from "@identgineer/brand";
import { describe, expect, it } from "vitest";
import { EXAMPLE_KIT, EXAMPLE_THEME } from "./example-kit.ts";

describe("the example kit a new session starts with", () => {
  it("is a kit the package accepts, with a logo and a mark that are the sanitiser's own output", () => {
    expect(EXAMPLE_KIT).toMatchObject({
      id: "harbour-coffee",
      name: "Harbour Coffee",
      tagline: "Slow mornings, strong cups.",
      typography: "humanist",
      corners: "soft",
      tone: "balanced",
    });
    expect(isSanitisedSvgLogo(EXAMPLE_KIT.logo)).toBe(true);
    expect(isSanitisedSvgLogo(EXAMPLE_KIT.mark)).toBe(true);
  });

  it("has the theme the package generates for it, of the kit itself", () => {
    expect(EXAMPLE_THEME).toEqual(generateBrandTheme(EXAMPLE_KIT));
    expect(EXAMPLE_THEME.kit).toEqual(EXAMPLE_KIT);
    expect(EXAMPLE_THEME.id).toBe("harbour-coffee");
  });
});
