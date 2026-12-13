import { describe, expect, it } from "vitest";
import { createHeldEvents } from "./held-events.ts";
import { START, rowOf } from "./test-support.ts";

describe("the events the collector holds", () => {
  it("numbers events in the order they arrived and stamps when they did", () => {
    const held = createHeldEvents(10, 50);
    held.add([rowOf(1), rowOf(2)], START + 5);
    held.add([rowOf(3)], START + 9);
    expect(held.all()).toEqual([
      { ...rowOf(1), serial: 1, receivedAt: START + 5 },
      { ...rowOf(2), serial: 2, receivedAt: START + 5 },
      { ...rowOf(3), serial: 3, receivedAt: START + 9 },
    ]);
  });

  it("holds an event once, as the endpoint de-duplicates on its id, and says how many were new", () => {
    const held = createHeldEvents(10, 50);
    expect(held.add([rowOf(1), rowOf(2)], START)).toEqual({ added: 2, repeated: 0 });
    expect(held.add([rowOf(2), rowOf(3), rowOf(3)], START + 1)).toEqual({
      added: 1,
      repeated: 2,
    });
    expect(held.all().map((event) => event.id)).toEqual([rowOf(1).id, rowOf(2).id, rowOf(3).id]);
  });

  it("drops the oldest when it holds more than its cap, and keeps counting from where it was", () => {
    const held = createHeldEvents(3, 50);
    held.add([rowOf(1), rowOf(2), rowOf(3)], START);
    held.add([rowOf(4), rowOf(5)], START);
    expect(held.all().map((event) => event.serial)).toEqual([3, 4, 5]);
    expect(held.limit).toBe(3);
  });

  it("holds only the newest of a single batch larger than its cap", () => {
    const held = createHeldEvents(2, 50);
    held.add([rowOf(1), rowOf(2), rowOf(3), rowOf(4)], START);
    expect(held.all().map((event) => event.serial)).toEqual([3, 4]);
  });

  it("gives a copy: what a reader does to it changes nothing held", () => {
    const held = createHeldEvents(3, 50);
    held.add([rowOf(1)], START);
    const copy = held.all() as unknown[];
    expect(Object.isFrozen(copy)).toBe(true);
    expect(() => copy.push(1)).toThrow(TypeError);
    expect(held.all()).toHaveLength(1);
  });

  it("forgets everything, and numbers from one again", () => {
    const held = createHeldEvents(3, 50);
    held.add([rowOf(1), rowOf(2)], START);
    held.clear();
    expect(held.all()).toEqual([]);
    held.add([rowOf(2)], START);
    expect(held.all().map((event) => event.serial)).toEqual([1]);
  });

  it("still knows an event it let go of to make room, so that sent again it is not held again", () => {
    const held = createHeldEvents(2, 5);
    held.add([rowOf(1), rowOf(2), rowOf(3)], START);
    expect(held.all().map((event) => event.id)).toEqual([rowOf(2).id, rowOf(3).id]);
    expect(held.add([rowOf(1)], START + 1)).toEqual({ added: 0, repeated: 1 });
    expect(held.all().map((event) => event.id)).toEqual([rowOf(2).id, rowOf(3).id]);
  });

  it("knows only the newest of the ids it has seen, up to its own cap, and says so", () => {
    const held = createHeldEvents(2, 3);
    held.add([rowOf(1), rowOf(2), rowOf(3), rowOf(4)], START);
    expect(held.seenLimit).toBe(3);
    // The first id fell out of what is remembered, as the page says, so it is held as new.
    expect(held.add([rowOf(1)], START + 1)).toEqual({ added: 1, repeated: 0 });
    expect(held.add([rowOf(4)], START + 2)).toEqual({ added: 0, repeated: 1 });
  });

  it("remembers no id after it is cleared", () => {
    const held = createHeldEvents(2, 5);
    held.add([rowOf(1)], START);
    held.clear();
    expect(held.add([rowOf(1)], START)).toEqual({ added: 1, repeated: 0 });
  });
});
