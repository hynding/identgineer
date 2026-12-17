// Writing a brand guide file in the browser: the writer as an entry of its own, which a page loads
// when a visitor asks for the file and not before. It loads the theme generator, the logo
// sanitiser and the tokens package's emitter, as the emit entry does. `guide-entry.test.ts` holds
// that this graph names no package but the tokens package and reads nothing from the disk.
export { emitBrandGuide } from "./emit-brand-guide.ts";
export type { BrandGuideOptions } from "./emit-brand-guide.ts";
