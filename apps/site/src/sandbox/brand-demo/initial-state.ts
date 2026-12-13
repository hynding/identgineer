import type { BrandDemoView, ShownKit } from "./demo-session.ts";
import { EXAMPLE_DOCUMENT_ID } from "./demo-kit-store.ts";
import { EXAMPLE_KIT, EXAMPLE_THEME } from "./example-kit.ts";
import { DEFAULT_REGION_LOOK } from "./region-look.ts";
import { themeProperties } from "./theme-properties.ts";

/**
 * What a new session shows of itself. The page is drawn on the server with it, so that what the
 * browser paints first is what the script then finds, and nothing below it moves when the script
 * runs. `initial-state.test.ts` holds it equal to what a new session says.
 */
export const INITIAL_VIEW: BrandDemoView = {
  kits: [{ documentId: EXAMPLE_DOCUMENT_ID, id: EXAMPLE_KIT.id, name: EXAMPLE_KIT.name }],
  shown: EXAMPLE_DOCUMENT_ID,
  editor: { run: 0, documentId: EXAMPLE_DOCUMENT_ID },
  full: false,
};

/** The kit it shows, with its theme: the properties are the ones the page's stylesheet states for it. */
export const INITIAL_SHOWN: ShownKit = {
  documentId: EXAMPLE_DOCUMENT_ID,
  kit: EXAMPLE_KIT,
  theme: EXAMPLE_THEME,
  properties: themeProperties(EXAMPLE_THEME),
};

export const INITIAL_LOOK = DEFAULT_REGION_LOOK;
