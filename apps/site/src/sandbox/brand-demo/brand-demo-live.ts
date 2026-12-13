/**
 * What the brand demo needs once its editor, its export or its swatches are asked for: the session
 * (which holds the generator) and the reader of the theme it makes. The page loads this module
 * with `import()` at that moment and not before, so that the generator, which is most of the page's
 * script, is neither fetched nor run by a visitor who only reads.
 */
export { createBrandSession } from "./demo-session.ts";
export { showThemeProperties, themeProperties } from "./theme-properties.ts";
