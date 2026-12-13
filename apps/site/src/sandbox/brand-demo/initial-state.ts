import type { BrandKit } from "@identgineer/brand";
import type { BrandDemoView } from "./demo-session.ts";
import { EXAMPLE_DOCUMENT_ID } from "./demo-limits.ts";
import { DEFAULT_REGION_LOOK } from "./region-look.ts";

/**
 * The example kit, as the package parses it (a colour is its red, green and blue), written out so
 * that the page can draw it without the generator or the parser of the package: the page loads
 * those only when the editor is asked for. `initial-state.test.ts` holds it equal to the example
 * kit.
 */
export const INITIAL_KIT: BrandKit = {
  id: "harbour-coffee",
  name: "Harbour Coffee",
  tagline: "Slow mornings, strong cups.",
  colors: { primary: [15, 118, 110], secondary: [194, 65, 12] },
  typography: "humanist",
  corners: "soft",
  tone: "balanced",
};

/**
 * What a new session shows of itself. The page is drawn on the server with it, so that what the
 * browser paints first is what the script then finds, and nothing below it moves when the script
 * runs. `initial-state.test.ts` holds it equal to what a new session says.
 */
export const INITIAL_VIEW: BrandDemoView = {
  kits: [{ documentId: EXAMPLE_DOCUMENT_ID, id: INITIAL_KIT.id, name: INITIAL_KIT.name }],
  shown: EXAMPLE_DOCUMENT_ID,
  editor: { run: 0, documentId: EXAMPLE_DOCUMENT_ID },
  full: false,
};

export const INITIAL_LOOK = DEFAULT_REGION_LOOK;
