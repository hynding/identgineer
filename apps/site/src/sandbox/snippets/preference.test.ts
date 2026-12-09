import { describe, expect, it } from "vitest";
import { FRAMEWORKS } from "./frameworks.ts";
import { PREFERENCE_KEY, readFrameworkPreference, saveFrameworkPreference } from "./preference.ts";

function storageOf(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
}

describe("the framework a visitor last chose", () => {
  it("is kept under one key, and read back", () => {
    const storage = storageOf();
    saveFrameworkPreference(() => storage, "vue");
    expect(storage.items).toEqual(new Map([[PREFERENCE_KEY, "vue"]]));
    expect(readFrameworkPreference(() => storage, FRAMEWORKS)).toBe("vue");
  });

  it("is HTML when nothing was chosen", () => {
    expect(readFrameworkPreference(() => storageOf(), FRAMEWORKS)).toBe("html");
  });

  it("is HTML when what was stored is not a framework of the panel", () => {
    for (const stored of ["", "svelte", "__proto__", "Vue", "react ", "constructor"]) {
      expect(
        readFrameworkPreference(() => storageOf({ [PREFERENCE_KEY]: stored }), FRAMEWORKS),
      ).toBe("html");
    }
  });

  it("is HTML when what was stored is a framework the panel was not given", () => {
    const storage = storageOf({ [PREFERENCE_KEY]: "vue" });
    expect(readFrameworkPreference(() => storage, ["html", "react"])).toBe("html");
    expect(readFrameworkPreference(() => storage, ["html", "vue"])).toBe("vue");
  });

  it("is HTML where storage cannot be reached, and saving there does nothing", () => {
    const refusing = () => {
      throw new Error("blocked");
    };
    expect(readFrameworkPreference(refusing, FRAMEWORKS)).toBe("html");
    expect(() => {
      saveFrameworkPreference(refusing, "react");
    }).not.toThrow();
    const full = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(readFrameworkPreference(() => full, FRAMEWORKS)).toBe("html");
    expect(() => {
      saveFrameworkPreference(() => full, "react");
    }).not.toThrow();
  });

  it("is HTML where there is no storage", () => {
    expect(readFrameworkPreference(() => null, FRAMEWORKS)).toBe("html");
    expect(() => {
      saveFrameworkPreference(() => null, "angular");
    }).not.toThrow();
  });
});
