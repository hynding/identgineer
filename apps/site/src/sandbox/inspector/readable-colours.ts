/** A number of a computed `color(srgb …)`, which a browser writes in full precision. */
const NUMBER = String.raw`-?[\d.]+(?:e[+-]?\d+)?`;
const SRGB = new RegExp(
  String.raw`color\(srgb\s+(${NUMBER})\s+(${NUMBER})\s+(${NUMBER})(?:\s*/\s*(${NUMBER}))?\)`,
  "gi",
);

/** The browser's own `rgb()` and `rgba()` of a colour, which it writes with commas. */
const COMMAS = /rgba?\((\d{1,3}), (\d{1,3}), (\d{1,3})(?:, ([\d.]+))?\)/gi;

const channel = (value: string) =>
  String(Math.min(255, Math.max(0, Math.round(Number(value) * 255))));
const alpha = (value: string) => String(Number(Number(value).toFixed(3)));

const written = (channels: string, opacity: string | undefined) =>
  opacity === undefined ? `rgb(${channels})` : `rgb(${channels} / ${alpha(opacity)})`;

/**
 * A browser gives a colour it has mixed, or a `light-dark()` pair it has chosen from, as
 * `color(srgb 0.109804 0.0705882 0.0627451 / 0.6)`, and any other sRGB colour as
 * `rgba(28, 18, 16, 0.6)`. This writes each such colour, wherever it is in a value (a shadow list, a
 * gradient), as `rgb(28 18 16 / 0.6)`: whole numbers, and an alpha of at most three decimals, so the
 * inspector shows one notation. Any other colour space stays as it is.
 */
export function readableColours(value: string): string {
  return value
    .replace(SRGB, (_match, red: string, green: string, blue: string, opacity?: string) =>
      written([red, green, blue].map(channel).join(" "), opacity),
    )
    .replace(COMMAS, (_match, red: string, green: string, blue: string, opacity?: string) =>
      written(`${red} ${green} ${blue}`, opacity),
    );
}
