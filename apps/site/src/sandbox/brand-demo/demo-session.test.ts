import { parseBrandKit, type BrandKit } from "@identgineer/brand";
import { generateBrandTheme } from "@identgineer/brand/edit";
import { describe, expect, it, vi } from "vitest";
import { EXAMPLE_DOCUMENT_ID, MAX_KITS } from "./demo-kit-store.ts";
import { createBrandSession } from "./demo-session.ts";
import { EXAMPLE_KIT } from "./example-kit.ts";
import { themeProperties } from "./theme-properties.ts";

function kitNamed(id: string, name = `Kit ${id}`): BrandKit {
  const result = parseBrandKit({
    id,
    name,
    colors: { primary: "#336699" },
    typography: "system",
    corners: "soft",
    tone: "balanced",
  });
  if (!result.ok) throw new Error(`the test's kit ${id} was refused`);
  return result.kit;
}

describe("a session of the brand demo", () => {
  it("starts on the example kit: listed, shown, and in the editor, which has saved nothing", () => {
    const session = createBrandSession();
    expect(session.view()).toEqual({
      kits: [{ documentId: EXAMPLE_DOCUMENT_ID, id: "harbour-coffee", name: "Harbour Coffee" }],
      shown: EXAMPLE_DOCUMENT_ID,
      editor: { run: 0, documentId: EXAMPLE_DOCUMENT_ID },
      full: false,
    });
    expect(session.editorKit()).toEqual(EXAMPLE_KIT);
    expect(session.shown()).toEqual({
      documentId: EXAMPLE_DOCUMENT_ID,
      kit: EXAMPLE_KIT,
      theme: generateBrandTheme(EXAMPLE_KIT),
      properties: themeProperties(generateBrandTheme(EXAMPLE_KIT)),
    });
    session.dispose();
  });

  it("shows a kit as it was saved, once the editor says it was, and keeps the editor as it is", async () => {
    const session = createBrandSession();
    const before = session.view().editor;
    const renamed = kitNamed("harbour-coffee", "Harbour Roasters");
    await session.demo.store.update(EXAMPLE_DOCUMENT_ID, renamed);
    session.saved(EXAMPLE_DOCUMENT_ID);
    expect(session.view().kits).toEqual([
      { documentId: EXAMPLE_DOCUMENT_ID, id: "harbour-coffee", name: "Harbour Roasters" },
    ]);
    expect(session.shown()?.kit).toEqual(renamed);
    expect(session.shown()?.properties).toEqual(themeProperties(generateBrandTheme(renamed)));
    expect(session.view().editor).toEqual(before);
    session.dispose();
  });

  it("follows a new kit's first save: it is listed and shown, and the editor goes on updating it, not restarted", async () => {
    const session = createBrandSession();
    expect(session.startNew()).toBe(true);
    expect(session.view().editor).toEqual({ run: 1, documentId: undefined });
    expect(session.editorKit()).toBeUndefined();
    const made = await session.demo.store.create(kitNamed("second"));
    if (!made.ok) throw new Error("not created");
    session.saved(made.record.documentId);
    expect(session.view()).toMatchObject({
      shown: made.record.documentId,
      editor: { run: 1, documentId: made.record.documentId },
    });
    expect(session.view().kits.map((kit) => kit.id)).toEqual(["harbour-coffee", "second"]);
    session.dispose();
  });

  it("starts the editor over on a kit chosen from the list, which is then the one shown", async () => {
    const session = createBrandSession();
    const made = await session.demo.store.create(kitNamed("second"));
    if (!made.ok) throw new Error("not created");
    session.choose(made.record.documentId);
    expect(session.view()).toMatchObject({
      shown: made.record.documentId,
      editor: { run: 1, documentId: made.record.documentId },
    });
    expect(session.editorKit()).toEqual(made.record.kit);
    session.choose("nothing-like-it");
    expect(session.view().shown).toBe(made.record.documentId);
    session.dispose();
  });

  it(`offers a new kit only while there are fewer than ${String(MAX_KITS)}`, async () => {
    const session = createBrandSession();
    for (let index = 1; index < MAX_KITS; index += 1) {
      await session.demo.store.create(kitNamed(`kit-${String(index)}`));
    }
    expect(session.view().full).toBe(true);
    const before = session.view();
    expect(session.startNew()).toBe(false);
    expect(session.view()).toEqual(before);
    session.dispose();
  });

  it("starts again with the example kit alone, on a new editor, as a new session shows it", async () => {
    const fresh = createBrandSession();
    const session = createBrandSession();
    await session.demo.store.create(kitNamed("second"));
    session.startNew();
    session.restart();
    expect({ ...session.view(), editor: { ...session.view().editor, run: 0 } }).toEqual(
      fresh.view(),
    );
    expect(session.view().editor.run).toBeGreaterThan(0);
    expect(session.editorKit()).toEqual(EXAMPLE_KIT);
    fresh.dispose();
    session.dispose();
  });

  it("shows nothing when the kit it shows is gone from the store", async () => {
    const session = createBrandSession();
    await session.demo.store.remove(EXAMPLE_DOCUMENT_ID);
    expect(session.shown()).toBeUndefined();
    session.dispose();
  });

  it("tells its listeners of each change, until it is disposed of", async () => {
    const session = createBrandSession();
    const heard = vi.fn();
    session.subscribe(heard);
    session.startNew();
    expect(heard).toHaveBeenCalledTimes(1);
    session.restart();
    expect(heard).toHaveBeenCalledTimes(3);
    session.dispose();
    await session.demo.store.create(kitNamed("second"));
    session.choose(EXAMPLE_DOCUMENT_ID);
    expect(heard).toHaveBeenCalledTimes(3);
  });
});
