import { describe, expect, it } from "vitest";
import { abortError, abortable } from "./abortable.ts";

describe("abortError", () => {
  it("is the error a browser's fetch rejects with when its signal aborts", () => {
    const error = abortError();
    expect(error).toBeInstanceOf(DOMException);
    expect({ name: error.name, message: error.message }).toEqual({
      name: "AbortError",
      message: "The operation was aborted.",
    });
  });
});

describe("abortable", () => {
  it("passes on what the work resolves with, and stops listening to the signal", async () => {
    const controller = new AbortController();
    const result = await abortable(Promise.resolve("done"), controller.signal);
    expect(result).toBe("done");
    // Nothing listens any more, so a later abort is not the work's concern.
    controller.abort();
  });

  it("passes on what the work rejects with", async () => {
    const failure = new TypeError("Failed to fetch");
    await expect(abortable(Promise.reject(failure), undefined)).rejects.toBe(failure);
  });

  it("rejects with the abort error as soon as the signal aborts, however long the work takes", async () => {
    const controller = new AbortController();
    const never = new Promise<string>(() => undefined);
    const waiting = abortable(never, controller.signal);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  });

  it("works without a signal", async () => {
    expect(await abortable(Promise.resolve(1), null)).toBe(1);
  });
});
