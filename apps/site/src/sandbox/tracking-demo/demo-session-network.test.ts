import { createManualClock, createSeededRandom } from "@identgineer/tracking/testing";
import { describe, expect, it, vi } from "vitest";
import { ANSWER_DELAY_MS } from "../mock-collector/limits.ts";
import { DEMO_ACTIONS } from "./demo-events.ts";
import { DEMO_SETTINGS, createDemoSession } from "./demo-session.ts";

/** The calls the tracker makes to the endpoint, counted where it makes them. */
const attempts = vi.hoisted(() => ({ count: 0 }));

vi.mock("../mock-collector/mock-collector.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../mock-collector/mock-collector.ts")>();
  return {
    ...actual,
    createMockCollector: (options: Parameters<typeof actual.createMockCollector>[0]) => {
      const collector = actual.createMockCollector(options);
      return {
        ...collector,
        fetch: (...args: Parameters<typeof collector.fetch>) => {
          attempts.count += 1;
          return collector.fetch(...args);
        },
      };
    },
  };
});

const START = Date.UTC(2026, 0, 1, 12, 0, 0);

const setup = () => {
  const clock = createManualClock(START);
  const seeded = createSeededRandom(11);
  const session = createDemoSession({
    clock,
    crypto: seeded.crypto,
    random: seeded.random,
    signals: () => ({}),
    hidden: () => () => undefined,
  });
  const advance = async (ms: number): Promise<void> => {
    clock.advance(ms);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  session.consent().grant();
  attempts.count = 0;
  return { session, advance };
};

const plan = DEMO_ACTIONS.find((candidate) => candidate.id === "plan");
if (plan === undefined) throw new Error("no action plan");

describe("the network the visitor takes down and brings back", () => {
  it("is one the tracker does not try while it is down, however long it waits", async () => {
    const { session, advance } = setup();
    session.setNetwork("offline");
    session.perform(plan);
    await advance(10 * DEMO_SETTINGS.flushInterval);
    expect(attempts.count).toBe(0);
    expect(session.view().waiting).toHaveLength(1);
  });

  it("is one the tracker tries at once when it is back, with no wait for a back-off, and is answered", async () => {
    const { session, advance } = setup();
    session.setNetwork("offline");
    session.perform(plan);
    await advance(10 * DEMO_SETTINGS.flushInterval);

    session.setNetwork("online");
    await advance(0);
    expect(attempts.count).toBe(1);
    await advance(ANSWER_DELAY_MS);
    const back = session.view();
    expect(back.requests.map((request) => request.status)).toEqual([202]);
    expect(back.delivered.map((event) => event.name)).toEqual(["plan_selected"]);
    expect([back.waiting, back.inFlight]).toEqual([[], []]);
  });
});
