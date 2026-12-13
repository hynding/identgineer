import { emitBrandThemeCss } from "@identgineer/brand/emit";
import { TABLE_LIGHT_CSS } from "@identgineer/components/table-light-css";
import { EXAMPLE_THEME } from "../src/sandbox/brand-demo/example-kit.ts";

/**
 * The source of the brand demo's one stylesheet: the rules the demo pages share, the page's own,
 * the rules of the preview table's cells (which the table adopts as a stylesheet only once its
 * script has loaded, so the server's drawing of the table would be shorter than the loaded one),
 * and the theme of the example kit as the brand package emits it. The server draws the preview
 * region in that theme from this file, so that the first paint is what the script then sets
 * through the region's style object, for the same kit; a kit the visitor makes is never written
 * here, only set by the script as custom property values.
 */
export function brandDemoStylesheetSource(demoRules: string, brandRules: string): string {
  return `${demoRules}\n${brandRules}\n${TABLE_LIGHT_CSS}\n${emitBrandThemeCss(EXAMPLE_THEME)}`;
}
