import { describe, expect, it } from "vitest";
import { MAX_KITS } from "./demo-kit-store.ts";
import { createBrandSession } from "./demo-session.ts";
import { DEFAULT_REGION_LOOK } from "./region-look.ts";
import { INITIAL_LOOK, INITIAL_SHOWN, INITIAL_VIEW } from "./initial-state.ts";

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

  it("shows the kit a new session shows, as saved, with the theme the stylesheet carries", () => {
    const session = createBrandSession();
    expect(session.shown()).toEqual(INITIAL_SHOWN);
    session.dispose();
  });

  it("holds one kit with room for more, and the preview in the region's default look", () => {
    expect(INITIAL_VIEW.kits).toHaveLength(1);
    expect(INITIAL_VIEW.kits.length).toBeLessThan(MAX_KITS);
    expect(INITIAL_VIEW.full).toBe(false);
    expect(INITIAL_LOOK).toEqual(DEFAULT_REGION_LOOK);
  });
});
