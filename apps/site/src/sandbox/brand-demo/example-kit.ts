import type { BrandKit, BrandTheme } from "@identgineer/brand";
import { generateBrandTheme, parseBrandKit } from "@identgineer/brand/edit";

function exampleKit(): BrandKit {
  const result = parseBrandKit({
    id: "harbour-coffee",
    name: "Harbour Coffee",
    tagline: "Slow mornings, strong cups.",
    colors: { primary: "#0f766e", secondary: "#c2410c" },
    typography: "humanist",
    corners: "soft",
    tone: "balanced",
  });
  if (!result.ok) throw new Error("the example kit is not a kit the package accepts");
  return result.kit;
}

/**
 * The kit a new session starts with, so the page is useful before anything is typed. It has no logo
 * or mark: the site's policy lets an image come only from the site's own files, and a logo is drawn
 * from the data of its drawing, so the browser would refuse it and say so in its console.
 */
export const EXAMPLE_KIT: BrandKit = exampleKit();

/** What the package generates for it, which the page's first paint wears. */
export const EXAMPLE_THEME: BrandTheme = generateBrandTheme(EXAMPLE_KIT);
