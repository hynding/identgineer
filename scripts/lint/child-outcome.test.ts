import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { childOutcome } from "./child-outcome.ts";

describe("a group's outcome, as its process sends it", () => {
  it("is the message a process sends before it closes, even one that arrives after the process exits", async () => {
    const child = new EventEmitter();
    const outcome = childOutcome<string>(child);
    child.emit("exit", 0, null);
    child.emit("message", "the outcome");
    child.emit("close", 0, null);
    expect(await outcome).toBe("the outcome");
  });

  it("is nothing when the process fails, whatever it sent", async () => {
    const child = new EventEmitter();
    const outcome = childOutcome<string>(child);
    child.emit("message", "the outcome");
    child.emit("exit", 1, null);
    child.emit("close", 1, null);
    expect(await outcome).toBeUndefined();
  });

  it("is nothing when the process never sends one", async () => {
    const child = new EventEmitter();
    const outcome = childOutcome<string>(child);
    child.emit("exit", 0, null);
    child.emit("close", 0, null);
    expect(await outcome).toBeUndefined();
  });
});
