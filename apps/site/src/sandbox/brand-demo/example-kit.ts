import type { BrandKit, BrandTheme } from "@identgineer/brand";
import { generateBrandTheme, parseBrandKit, sanitiseSvgLogo } from "@identgineer/brand/edit";

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 48"><circle cx="24" cy="24" r="20" fill="#0f766e"/><path d="M14 30 L24 12 L34 30 Z" fill="#ffffff"/><rect x="52" y="14" width="96" height="6" rx="3" fill="#0f766e"/><rect x="52" y="28" width="64" height="6" rx="3" fill="#c2410c"/></svg>`;

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#0f766e"/><path d="M14 30 L24 12 L34 30 Z" fill="#ffffff"/></svg>`;

/** The sanitiser's own output for a drawing written here: a kit holds nothing else. */
function sanitised(svg: string): string {
  const result = sanitiseSvgLogo(svg);
  if (!result.ok) throw new Error("the example kit's drawing is not one the sanitiser accepts");
  return result.svg;
}

function exampleKit(): BrandKit {
  const result = parseBrandKit({
    id: "harbour-coffee",
    name: "Harbour Coffee",
    tagline: "Slow mornings, strong cups.",
    colors: { primary: "#0f766e", secondary: "#c2410c" },
    typography: "humanist",
    corners: "soft",
    tone: "balanced",
    logo: sanitised(LOGO),
    mark: sanitised(MARK),
  });
  if (!result.ok) throw new Error("the example kit is not a kit the package accepts");
  return result.kit;
}

/** The kit a new session starts with, so the page is useful before anything is typed. */
export const EXAMPLE_KIT: BrandKit = exampleKit();

/** What the package generates for it, which the page's first paint wears. */
export const EXAMPLE_THEME: BrandTheme = generateBrandTheme(EXAMPLE_KIT);
