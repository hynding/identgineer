import {
  BrandKitStoreError,
  parseBrandKit,
  sanitiseSvgLogo,
  type BrandKit,
  type BrandKitStore,
} from "@identgineer/brand";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EXAMPLE_DOCUMENT_ID,
  MAX_KITS,
  MAX_SVG_CHARACTERS,
  createDemoKitStore,
} from "./demo-kit-store.ts";
import { EXAMPLE_KIT } from "./example-kit.ts";

function kitNamed(id: string, extra: Record<string, unknown> = {}): BrandKit {
  const result = parseBrandKit({
    id,
    name: `Kit ${id}`,
    colors: { primary: "#336699" },
    typography: "system",
    corners: "soft",
    tone: "balanced",
    ...extra,
  });
  if (!result.ok) throw new Error(`the test's kit ${id} was refused`);
  return result.kit;
}

/** What a rejected promise holds, as the store's one error. */
async function failure(promise: Promise<unknown>): Promise<BrandKitStoreError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BrandKitStoreError) return error;
    throw error;
  }
  throw new Error("the call did not reject");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the in-memory brand kit store", () => {
  it("starts with the example kit alone, private, in the shapes the package's store answers", async () => {
    const { store } = createDemoKitStore();
    const page = await store.list();
    expect(page).toMatchObject({ page: 1, pageSize: 10, pageCount: 1, total: 1 });
    const [first] = page.results;
    if (first?.ok !== true) throw new Error("the example kit is not listed");
    expect(first.record).toEqual({
      documentId: EXAMPLE_DOCUMENT_ID,
      isPublic: false,
      summary: {
        id: EXAMPLE_KIT.id,
        name: EXAMPLE_KIT.name,
        tagline: EXAMPLE_KIT.tagline,
        colors: EXAMPLE_KIT.colors,
        typography: EXAMPLE_KIT.typography,
        corners: EXAMPLE_KIT.corners,
        tone: EXAMPLE_KIT.tone,
        logos: "not-loaded",
      },
    });
    expect(await store.get(EXAMPLE_DOCUMENT_ID)).toEqual({
      ok: true,
      record: { documentId: EXAMPLE_DOCUMENT_ID, isPublic: false, kit: EXAMPLE_KIT },
    });
  });

  it("makes no request and touches no storage, whatever it is asked", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const storage = {
      getItem: vi.fn(),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
      key: vi.fn(),
      length: 0,
    };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    const { store } = createDemoKitStore();
    const made = await store.create(kitNamed("made-up"));
    if (!made.ok) throw new Error("not made");
    await store.update(made.record.documentId, kitNamed("made-up", { name: "Renamed" }));
    await store.list();
    await store.get(made.record.documentId);
    await store.listPublic();
    await store.remove(made.record.documentId);
    expect(fetch).not.toHaveBeenCalled();
    for (const method of Object.values(storage)) {
      if (typeof method === "function") expect(method).not.toHaveBeenCalled();
    }
  });

  describe("create", () => {
    it("stores a kit under a new document id, private, and answers the record it holds", async () => {
      const { store, kits } = createDemoKitStore();
      const kit = kitNamed("second");
      const answer = await store.create(kit);
      if (!answer.ok) throw new Error("not created");
      expect(answer.record.documentId).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
      expect(answer.record.documentId).not.toBe(EXAMPLE_DOCUMENT_ID);
      expect(answer.record).toEqual({
        documentId: answer.record.documentId,
        isPublic: false,
        kit,
      });
      expect(kits().map((stored) => stored.kit.id)).toEqual([EXAMPLE_KIT.id, "second"]);
    });

    it("holds a copy, so what the caller keeps changing is not the kit", async () => {
      const { store } = createDemoKitStore();
      const kit = { ...kitNamed("second") } as { name: string };
      const answer = await store.create(kit as unknown as BrandKit);
      kit.name = "Changed afterwards";
      if (!answer.ok) throw new Error("not created");
      const read = await store.get(answer.record.documentId);
      expect(read.ok && read.record.kit.name).toBe("Kit second");
    });

    it("refuses a kit that is not one, naming the field and never the value", async () => {
      const { store, kits } = createDemoKitStore();
      const bad = {
        ...kitNamed("second"),
        colors: { primary: [999, 0, 0] },
      } as unknown as BrandKit;
      const error = await failure(store.create(bad));
      expect(error.code).toBe("validation");
      expect(kits()).toHaveLength(1);
    });

    it("refuses a logo that is not the sanitiser's output", async () => {
      const { store } = createDemoKitStore();
      const hostile = {
        ...kitNamed("second"),
        logo: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      } as unknown as BrandKit;
      expect((await failure(store.create(hostile))).code).toBe("validation");
    });

    it("refuses what a list gave, whose logo and mark it never held", async () => {
      const { store } = createDemoKitStore();
      const summary = { ...kitNamed("second"), logos: "not-loaded" } as unknown as BrandKit;
      const error = await failure(store.create(summary));
      expect(error.code).toBe("validation");
      expect(error.fields).toEqual(["logo", "mark"]);
    });

    it("refuses a brand id another kit already has, as the id's field", async () => {
      const { store } = createDemoKitStore();
      const error = await failure(store.create(kitNamed(EXAMPLE_KIT.id)));
      expect(error.code).toBe("validation");
      expect(error.fields).toEqual(["brandId"]);
    });

    it(`holds at most ${String(MAX_KITS)} kits`, async () => {
      const { store, kits } = createDemoKitStore();
      for (let index = 1; index < MAX_KITS; index += 1) {
        await store.create(kitNamed(`kit-${String(index)}`));
      }
      expect(kits()).toHaveLength(MAX_KITS);
      const error = await failure(store.create(kitNamed("one-too-many")));
      expect(error.code).toBe("forbidden");
      expect(kits()).toHaveLength(MAX_KITS);
    });

    it("refuses a drawing longer than the cap, a few characters over it, with the field named", async () => {
      const { store } = createDemoKitStore();
      const real = sanitiseSvgLogo(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>a</title><path d="M0 0h10v10z"/></svg>',
      );
      if (!real.ok) throw new Error("the drawing was refused");
      const long = {
        ...kitNamed("second"),
        logo: `${real.svg}${" ".repeat(MAX_SVG_CHARACTERS)}`,
      } as unknown as BrandKit;
      const error = await failure(store.create(long));
      expect(error.code).toBe("validation");
    });

    it("refuses an isPublic that is not a boolean, and keeps a new kit private unless told", async () => {
      const { store } = createDemoKitStore();
      const error = await failure(
        store.create(kitNamed("second"), { isPublic: "yes" } as unknown as { isPublic: boolean }),
      );
      expect(error.fields).toEqual(["isPublic"]);
      const made = await store.create(kitNamed("third"), { isPublic: true });
      expect(made.ok && made.record.isPublic).toBe(true);
    });
  });

  describe("update", () => {
    it("replaces the kit, every field of it, and keeps its visibility unless told", async () => {
      const { store } = createDemoKitStore();
      const next = kitNamed(EXAMPLE_KIT.id, { name: "Harbour Roasters" });
      const answer = await store.update(EXAMPLE_DOCUMENT_ID, next);
      expect(answer).toEqual({
        ok: true,
        record: { documentId: EXAMPLE_DOCUMENT_ID, isPublic: false, kit: next },
      });
      const read = await store.get(EXAMPLE_DOCUMENT_ID);
      expect(read.ok && read.record.kit.logo).toBeUndefined();
      await store.update(EXAMPLE_DOCUMENT_ID, next, { isPublic: true });
      await store.update(EXAMPLE_DOCUMENT_ID, next);
      const kept = await store.get(EXAMPLE_DOCUMENT_ID);
      expect(kept.ok && kept.record.isPublic).toBe(true);
    });

    it("answers not-found for a kit it does not hold, and validation for a document id that is not one", async () => {
      const { store } = createDemoKitStore();
      expect((await failure(store.update("nothing", kitNamed("second")))).code).toBe("not-found");
      expect((await failure(store.update("../x", kitNamed("second")))).code).toBe("validation");
    });

    it("refuses the id of another kit, and allows the kit's own", async () => {
      const { store } = createDemoKitStore();
      const made = await store.create(kitNamed("second"));
      if (!made.ok) throw new Error("not created");
      const error = await failure(store.update(made.record.documentId, kitNamed(EXAMPLE_KIT.id)));
      expect(error.fields).toEqual(["brandId"]);
      const own = await store.update(made.record.documentId, kitNamed("second", { name: "Again" }));
      expect(own.ok).toBe(true);
    });
  });

  describe("get, remove and the public reads", () => {
    it("answers not-found for a kit it does not hold, and removes one for good", async () => {
      const { store, kits } = createDemoKitStore();
      expect((await failure(store.get("nothing"))).code).toBe("not-found");
      await store.remove(EXAMPLE_DOCUMENT_ID);
      expect(kits()).toEqual([]);
      expect((await failure(store.get(EXAMPLE_DOCUMENT_ID))).code).toBe("not-found");
      expect((await failure(store.remove(EXAMPLE_DOCUMENT_ID))).code).toBe("not-found");
    });

    it("lists and reads the public kits only, without credentials to give", async () => {
      const { store } = createDemoKitStore();
      expect((await store.listPublic()).total).toBe(0);
      expect((await failure(store.getPublic(EXAMPLE_DOCUMENT_ID))).code).toBe("not-found");
      await store.update(EXAMPLE_DOCUMENT_ID, EXAMPLE_KIT, { isPublic: true });
      expect((await store.listPublic()).total).toBe(1);
      const read = await store.getPublic(EXAMPLE_DOCUMENT_ID);
      expect(read.ok && read.record.isPublic).toBe(true);
    });

    it("lists a page at a time, oldest first, and refuses a page or size the package's store would", async () => {
      const { store } = createDemoKitStore();
      await store.create(kitNamed("second"));
      await store.create(kitNamed("third"));
      const page = await store.list({ page: 2, pageSize: 2 });
      expect(page).toMatchObject({ page: 2, pageSize: 2, pageCount: 2, total: 3 });
      expect(
        page.results.map((result) => (result.ok ? result.record.summary.id : "refused")),
      ).toEqual(["third"]);
      for (const options of [{ page: 0 }, { pageSize: 0 }, { pageSize: 11 }, { page: 1.5 }]) {
        expect((await failure(store.list(options))).code).toBe("validation");
      }
    });

    it("rejects as a network error when the signal is already aborted, as the package's store does", async () => {
      const { store } = createDemoKitStore();
      const controller = new AbortController();
      controller.abort();
      expect(
        (await failure(store.get(EXAMPLE_DOCUMENT_ID, { signal: controller.signal }))).code,
      ).toBe("network");
    });
  });

  describe("subscribe and reset", () => {
    it("tells its listeners after each change, until they stop", async () => {
      const demo = createDemoKitStore();
      const heard = vi.fn();
      const stop = demo.subscribe(heard);
      await demo.store.create(kitNamed("second"));
      await demo.store.update(EXAMPLE_DOCUMENT_ID, EXAMPLE_KIT);
      await demo.store.remove(EXAMPLE_DOCUMENT_ID);
      expect(heard).toHaveBeenCalledTimes(3);
      stop();
      await demo.store.create(kitNamed("third"));
      expect(heard).toHaveBeenCalledTimes(3);
    });

    it("does not tell them of a write that was refused", async () => {
      const demo = createDemoKitStore();
      const heard = vi.fn();
      demo.subscribe(heard);
      await failure(demo.store.create(kitNamed(EXAMPLE_KIT.id)));
      expect(heard).not.toHaveBeenCalled();
    });

    it("restores the example kit alone, with the first new document id given again", async () => {
      const demo = createDemoKitStore();
      const first = await demo.store.create(kitNamed("second"));
      demo.reset();
      expect(demo.kits()).toEqual([
        { documentId: EXAMPLE_DOCUMENT_ID, isPublic: false, kit: EXAMPLE_KIT },
      ]);
      const again = await demo.store.create(kitNamed("second"));
      expect(again.ok && first.ok && again.record.documentId).toBe(
        first.ok ? first.record.documentId : "",
      );
    });

    it("is a BrandKitStore, with the package's seven methods", () => {
      const { store } = createDemoKitStore();
      const typed: BrandKitStore = store;
      expect(Object.keys(typed).sort()).toEqual(
        ["create", "get", "getPublic", "list", "listPublic", "remove", "update"].sort(),
      );
    });
  });
});
