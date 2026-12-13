import { parseBrandKit, type BrandKit, type BrandTheme } from "@identgineer/brand";
import { generateBrandTheme } from "@identgineer/brand/edit";
import { describe, expect, it, vi } from "vitest";
import { EXAMPLE_DOCUMENT_ID, MAX_KITS } from "./demo-kit-store.ts";
import { createBrandSession } from "./demo-session.ts";
import { EXAMPLE_KIT } from "./example-kit.ts";
import { themeProperties, type ThemeProperties } from "./theme-properties.ts";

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

  it("does not start the editor over on the kit it is already on, so that what was typed in it is not lost", async () => {
    const session = createBrandSession();
    const heard = vi.fn();
    session.subscribe(heard);
    const before = session.view();
    expect(session.choose(EXAMPLE_DOCUMENT_ID)).toBe(false);
    expect(session.view()).toEqual(before);
    expect(heard).not.toHaveBeenCalled();
    const made = await session.demo.store.create(kitNamed("second"));
    if (!made.ok) throw new Error("not created");
    heard.mockClear();
    expect(session.choose(made.record.documentId)).toBe(true);
    expect(session.view().editor.run).toBe(before.editor.run + 1);
    expect(session.choose(made.record.documentId)).toBe(false);
    expect(session.view().editor.run).toBe(before.editor.run + 1);
    expect(heard).toHaveBeenCalledTimes(1);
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
    expect(heard).toHaveBeenCalledTimes(2);
    session.dispose();
    const made = await session.demo.store.create(kitNamed("second"));
    if (!made.ok) throw new Error("not created");
    session.choose(made.record.documentId);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("a session whose reader of themes refuses a theme", () => {
  const refusing = (bad: string) =>
    vi.fn((theme: BrandTheme): ThemeProperties => {
      if (theme.id === bad) throw new Error("not the emitter's");
      return themeProperties(theme);
    });

  it("keeps showing the last theme it could read, says so, and reads the refused kit once", async () => {
    const readTheme = refusing("bad");
    const session = createBrandSession({ readTheme });
    const good = session.shown();
    expect(good?.kit.id).toBe("harbour-coffee");
    expect(session.problem()).toBeUndefined();
    const made = await session.demo.store.create(kitNamed("bad"));
    if (!made.ok) throw new Error("not created");
    session.choose(made.record.documentId);
    expect(session.shown()).toBe(good);
    expect(session.shown()).toBe(good);
    expect(session.problem()).toMatch(/could not be shown/);
    expect(readTheme.mock.calls.filter(([theme]) => theme.id === "bad")).toHaveLength(1);
    session.dispose();
  });

  it("goes back to showing a kit, and says nothing, once the shown kit is one it can read", async () => {
    const session = createBrandSession({ readTheme: refusing("bad") });
    const made = await session.demo.store.create(kitNamed("bad"));
    if (!made.ok) throw new Error("not created");
    session.choose(made.record.documentId);
    session.shown();
    expect(session.problem()).toBeDefined();
    session.choose(EXAMPLE_DOCUMENT_ID);
    expect(session.shown()?.kit.id).toBe("harbour-coffee");
    expect(session.problem()).toBeUndefined();
    session.dispose();
  });

  it("starts again without the problem", async () => {
    const session = createBrandSession({ readTheme: refusing("bad") });
    const made = await session.demo.store.create(kitNamed("bad"));
    if (!made.ok) throw new Error("not created");
    session.choose(made.record.documentId);
    session.shown();
    session.restart();
    expect(session.shown()?.kit.id).toBe("harbour-coffee");
    expect(session.problem()).toBeUndefined();
    session.dispose();
  });

  it("shows nothing, and says so, when it never could read a theme", () => {
    const session = createBrandSession({
      readTheme: () => {
        throw new Error("never");
      },
    });
    expect(session.shown()).toBeUndefined();
    expect(session.problem()).toMatch(/could not be shown/);
    session.dispose();
  });
});
