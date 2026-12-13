import { describe, expect, it } from "vitest";
import { QUEUE_KEY, queuedEvents } from "./queue-view.ts";
import { STORAGE_QUOTA_CHARACTERS, createDemoStorage } from "./demo-storage.ts";

const event = (n: number) => ({
  id: `event${String(n).padStart(17, "0")}`,
  name: "plan_selected",
  at: 1_700_000_000_000 + n,
  path: "/shop/",
  properties: { plan: "pro" },
});

const storedWith = (text: string) => {
  const storage = createDemoStorage();
  storage.setItem(QUEUE_KEY, text);
  return storage;
};

describe("the events the tracker holds in the demo's storage", () => {
  it("are none while the tracker has written no queue", () => {
    expect(queuedEvents(createDemoStorage())).toEqual([]);
  });

  it("are the events of the stored queue, in its order, with what the page shows of each", () => {
    const storage = storedWith(JSON.stringify({ v: 1, events: [event(1), event(2)] }));
    expect(queuedEvents(storage)).toEqual([event(1), event(2)]);
  });

  it("leaves out an event's session, which the tracker never stores in a queue, and any key it does not show", () => {
    const stored = { ...event(1), session: "session000000000000001" };
    expect(queuedEvents(storedWith(JSON.stringify({ v: 1, events: [stored] })))).toEqual([
      event(1),
    ]);
  });

  it.each([
    ["text that is not JSON", "{not json"],
    ["a list", "[]"],
    ["another version", JSON.stringify({ v: 2, events: [event(1)] })],
    ["no events", JSON.stringify({ v: 1 })],
    ["an extra key", JSON.stringify({ v: 1, events: [event(1)], extra: true })],
    ["an event that is not one", JSON.stringify({ v: 1, events: [{ id: "x" }] })],
    ["an own __proto__", '{"v":1,"events":[],"__proto__":{"polluted":true}}'],
  ])("are none for %s, which no tracker wrote", (_what, text) => {
    expect(queuedEvents(storedWith(text))).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("are none when any one of them is not an event, and not the others, since a queue the tracker wrote has no such event", () => {
    const text = JSON.stringify({ v: 1, events: [event(1), { id: "x" }, event(3)] });
    expect(queuedEvents(storedWith(text))).toEqual([]);
  });

  it("are none for a text no tracker could have written under its caps, which is not parsed", () => {
    const huge = JSON.stringify({
      v: 1,
      events: Array.from({ length: 300 }, (_, index) => event(index)),
    });
    expect(huge.length).toBeGreaterThan(STORAGE_QUOTA_CHARACTERS);
    expect(queuedEvents({ getItem: () => huge })).toEqual([]);
  });
});
