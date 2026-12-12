import { describe, expect, it } from "vitest";
import { createStore } from "./store.ts";

describe("the store's account record", () => {
  it("has no field that could hold the password: a salt and a digest", () => {
    const store = createStore();
    const user = store.addUser({
      username: "ada",
      email: "ada@example.test",
      salt: "salt-1",
      digest: "d".repeat(64),
      createdAt: 0,
    });
    expect(Object.keys(user).sort()).toEqual(
      ["createdAt", "digest", "documentId", "email", "id", "salt", "username"].sort(),
    );
  });

  it("numbers accounts from 1 and finds one by address or by name, never by a property of Object", () => {
    const store = createStore();
    const ada = store.addUser({
      username: "ada",
      email: "ada@example.test",
      salt: "s",
      digest: "d",
      createdAt: 0,
    });
    expect(store.findAccount("ADA@example.test")).toBe(ada);
    expect(store.findAccount("ada")).toBe(ada);
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "length"]) {
      expect(store.findAccount(name), name).toBeUndefined();
    }
    expect(ada.id).toBe(1);
  });
});
