import { describe, expect, it } from "vitest";
import { createHeldEvents } from "./held-events.ts";
import { START, eventOf } from "./test-support.ts";

describe("the events the collector holds", () => {
  it("numbers events in the order they arrived and stamps when they did", () => {
    const held = createHeldEvents(10);
    held.add([eventOf(1), eventOf(2)], START + 5);
    held.add([eventOf(3)], START + 9);
    expect(held.all()).toEqual([
      { ...eventOf(1), serial: 1, receivedAt: START + 5 },
      { ...eventOf(2), serial: 2, receivedAt: START + 5 },
      { ...eventOf(3), serial: 3, receivedAt: START + 9 },
    ]);
  });

  it("holds an event once, as the endpoint de-duplicates on its id, and says how many were new", () => {
    const held = createHeldEvents(10);
    expect(held.add([eventOf(1), eventOf(2)], START)).toEqual({ added: 2, repeated: 0 });
    expect(held.add([eventOf(2), eventOf(3), eventOf(3)], START + 1)).toEqual({
      added: 1,
      repeated: 2,
    });
    expect(held.all().map((event) => event.id)).toEqual([
      eventOf(1).id,
      eventOf(2).id,
      eventOf(3).id,
    ]);
  });

  it("drops the oldest when it holds more than its cap, and keeps counting from where it was", () => {
    const held = createHeldEvents(3);
    held.add([eventOf(1), eventOf(2), eventOf(3)], START);
    held.add([eventOf(4), eventOf(5)], START);
    expect(held.all().map((event) => event.serial)).toEqual([3, 4, 5]);
    expect(held.limit).toBe(3);
  });

  it("holds only the newest of a single batch larger than its cap", () => {
    const held = createHeldEvents(2);
    held.add([eventOf(1), eventOf(2), eventOf(3), eventOf(4)], START);
    expect(held.all().map((event) => event.serial)).toEqual([3, 4]);
  });

  it("gives a copy: what a reader does to it changes nothing held", () => {
    const held = createHeldEvents(3);
    held.add([eventOf(1)], START);
    const copy = held.all() as unknown[];
    expect(Object.isFrozen(copy)).toBe(true);
    expect(() => copy.push(1)).toThrow(TypeError);
    expect(held.all()).toHaveLength(1);
  });

  it("forgets everything, and numbers from one again", () => {
    const held = createHeldEvents(3);
    held.add([eventOf(1), eventOf(2)], START);
    held.clear();
    expect(held.all()).toEqual([]);
    held.add([eventOf(2)], START);
    expect(held.all().map((event) => event.serial)).toEqual([1]);
  });
});
