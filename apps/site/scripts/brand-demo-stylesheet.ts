import { emitBrandThemeCss } from "@identgineer/brand/emit";
import { EXAMPLE_THEME } from "../src/sandbox/brand-demo/example-kit.ts";

/**
 * The source of the brand demo's one stylesheet: the rules the demo pages share, the page's own,
 * and the theme of the example kit as the brand package emits it. The server draws the preview
 * region in that theme from this file, so that the first paint is what the script then sets
 * through the region's style object, for the same kit; a kit the visitor makes is never written
 * here, only set by the script as custom property values.
 */
export function brandDemoStylesheetSource(demoRules: string, brandRules: string): string {
  return `${demoRules}\n${brandRules}\n${emitBrandThemeCss(EXAMPLE_THEME)}`;
}
