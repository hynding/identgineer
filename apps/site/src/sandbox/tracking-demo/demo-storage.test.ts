import { describe, expect, it } from "vitest";
import { STORAGE_QUOTA_CHARACTERS, createDemoStorage } from "./demo-storage.ts";

describe("the demo's storage", () => {
  it("reads back what was written, and nothing for a key that was not", () => {
    const storage = createDemoStorage();
    expect(storage.getItem("a")).toBeNull();
    storage.setItem("a", "1");
    expect(storage.getItem("a")).toBe("1");
    storage.removeItem("a");
    expect(storage.getItem("a")).toBeNull();
  });

  it("lists each key with the characters its value holds, in the order they were first written", () => {
    const storage = createDemoStorage();
    storage.setItem("b", "xx");
    storage.setItem("a", "y");
    storage.setItem("b", "xxxx");
    expect(storage.entries()).toEqual([
      { key: "b", characters: 4 },
      { key: "a", characters: 1 },
    ]);
  });

  it("counts writes and removals that changed something, and not reads or removals of what was never there", () => {
    const storage = createDemoStorage();
    storage.getItem("a");
    storage.removeItem("a");
    expect(storage.counts()).toEqual({ writes: 0, removals: 0 });
    storage.setItem("a", "1");
    storage.setItem("a", "2");
    storage.removeItem("a");
    storage.removeItem("a");
    expect(storage.counts()).toEqual({ writes: 2, removals: 1 });
  });

  it("keeps a key named like an Object method, or __proto__, as the key it is", () => {
    const storage = createDemoStorage();
    for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(storage.getItem(key)).toBeNull();
      storage.setItem(key, `value of ${key}`);
    }
    expect(storage.getItem("__proto__")).toBe("value of __proto__");
    expect(storage.entries().map((entry) => entry.key)).toEqual([
      "__proto__",
      "constructor",
      "toString",
      "hasOwnProperty",
    ]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses, as a full browser storage does, a write that would hold more than its quota, and keeps what it had", () => {
    const storage = createDemoStorage();
    storage.setItem("kept", "1");
    const refused = (): void => {
      storage.setItem("big", "x".repeat(STORAGE_QUOTA_CHARACTERS));
    };
    expect(refused).toThrow(expect.objectContaining({ name: "QuotaExceededError" }));
    expect(storage.entries()).toEqual([{ key: "kept", characters: 1 }]);
    expect(storage.counts().writes).toBe(1);
  });

  it("holds exactly its quota and refuses a character more", () => {
    const storage = createDemoStorage();
    storage.setItem("k", "x".repeat(STORAGE_QUOTA_CHARACTERS - 1));
    expect(storage.entries()).toEqual([{ key: "k", characters: STORAGE_QUOTA_CHARACTERS - 1 }]);
    expect(() => {
      storage.setItem("z", "");
    }).toThrow(expect.objectContaining({ name: "QuotaExceededError" }));
    expect(storage.entries()).toHaveLength(1);
  });

  it("allows a write that replaces a value with one that fits, even when the old and new together would not", () => {
    const storage = createDemoStorage();
    const half = "x".repeat(STORAGE_QUOTA_CHARACTERS / 2 - 1);
    storage.setItem("a", half);
    storage.setItem("a", half);
    expect(storage.getItem("a")).toBe(half);
  });

  it("tells its listeners after a change, and not after a read", () => {
    const storage = createDemoStorage();
    let notices = 0;
    const stop = storage.subscribe(() => {
      notices += 1;
    });
    storage.getItem("a");
    storage.setItem("a", "1");
    storage.removeItem("a");
    storage.removeItem("a");
    stop();
    storage.setItem("a", "1");
    expect(notices).toBe(2);
  });

  it("forgets everything and its counts on clear, as a new visit would", () => {
    const storage = createDemoStorage();
    storage.setItem("a", "1");
    storage.clear();
    expect([storage.entries(), storage.counts()]).toEqual([[], { writes: 0, removals: 0 }]);
  });

  it("turns a value that is not text into text, as a browser's storage does", () => {
    const storage = createDemoStorage();
    storage.setItem("n", 5 as unknown as string);
    expect(storage.getItem("n")).toBe("5");
  });
});
