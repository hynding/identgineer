import { describe, expect, it } from "vitest";
import { SVG_LOGO_LIMITS, parseBrandKit } from "@identgineer/brand/edit";
import { createBrandSession } from "./demo-session.ts";
import { LOGO_LIMIT_KIB, MAX_KITS } from "./demo-limits.ts";
import { EXAMPLE_KIT } from "./example-kit.ts";
import { DEFAULT_REGION_LOOK } from "./region-look.ts";
import { INITIAL_KIT, INITIAL_LOOK, INITIAL_VIEW } from "./initial-state.ts";

// The page draws these on the server, so that what the browser paints first is what the script
// then finds: a block that is the same before and after the script does not move what follows it.
describe("what the brand demo shows before anything has been done", () => {
  it("is what a new session shows of itself", () => {
    const session = createBrandSession();
    expect(session.view()).toEqual(INITIAL_VIEW);
    session.dispose();
  });

  it("is what a session shows after starting again, but for the editor's run", () => {
    const session = createBrandSession();
    session.startNew();
    session.restart();
    expect({ ...session.view(), editor: INITIAL_VIEW.editor }).toEqual(INITIAL_VIEW);
    session.dispose();
  });

  it("shows the kit a new session shows, as saved, whose theme the stylesheet carries under the kit's id", () => {
    const session = createBrandSession();
    expect(session.shown()?.kit).toEqual(INITIAL_KIT);
    expect(session.shown()?.theme.id).toBe(INITIAL_KIT.id);
    session.dispose();
  });

  it("is the kit the package parses the example kit's source to, which is the example kit", () => {
    const parsed = parseBrandKit({
      id: "harbour-coffee",
      name: "Harbour Coffee",
      tagline: "Slow mornings, strong cups.",
      colors: { primary: "#0f766e", secondary: "#c2410c" },
      typography: "humanist",
      corners: "soft",
      tone: "balanced",
    });
    expect(parsed.ok && parsed.kit).toEqual(INITIAL_KIT);
    expect(EXAMPLE_KIT).toEqual(INITIAL_KIT);
  });

  it("states the logo limit the page draws on the server as the sanitiser holds it", () => {
    expect(LOGO_LIMIT_KIB * 1024).toBe(SVG_LOGO_LIMITS.inputBytes);
  });

  it("holds one kit with room for more, and the preview in the region's default look", () => {
    expect(INITIAL_VIEW.kits).toHaveLength(1);
    expect(INITIAL_VIEW.kits.length).toBeLessThan(MAX_KITS);
    expect(INITIAL_VIEW.full).toBe(false);
    expect(INITIAL_LOOK).toEqual(DEFAULT_REGION_LOOK);
  });
});
