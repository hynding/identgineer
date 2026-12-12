import { createManualClock } from "@identgineer/identity/testing";
import { describe, expect, it } from "vitest";
import { ADDRESS_THROTTLE_PER_MINUTE, THROTTLE_PER_MINUTE } from "./limits.ts";
import { createThrottle } from "./throttle.ts";

const setup = () => {
  const clock = createManualClock(1_000_000);
  return { clock, throttle: createThrottle(clock) };
};

describe("the throttle", () => {
  it("allows a bucket's turns a minute and then says how many seconds are left", () => {
    const { clock, throttle } = setup();
    expect([1, 2, 3].map(() => throttle.take("a", 3))).toEqual([undefined, undefined, undefined]);
    clock.advance(20_000);
    expect(throttle.take("a", 3)).toBe(40);
  });

  it("rounds the wait up to whole seconds and never says 0", () => {
    const { clock, throttle } = setup();
    throttle.take("a", 1);
    clock.advance(59_900);
    expect(throttle.take("a", 1)).toBe(1);
  });

  it("starts a new window once a minute has passed since the first turn", () => {
    const { clock, throttle } = setup();
    throttle.take("a", 1);
    expect(throttle.take("a", 1)).toBe(60);
    clock.advance(60_000);
    expect(throttle.take("a", 1)).toBeUndefined();
  });

  it("counts every bucket on its own", () => {
    const { throttle } = setup();
    throttle.take("a", 1);
    expect(throttle.take("b", 1)).toBeUndefined();
  });

  it("is emptied by reset", () => {
    const { throttle } = setup();
    throttle.take("a", 1);
    throttle.reset();
    expect(throttle.take("a", 1)).toBeUndefined();
  });

  it("holds buckets named by hostile text as buckets, never as properties", () => {
    const { throttle } = setup();
    expect(throttle.take("__proto__", 1)).toBeUndefined();
    expect(throttle.take("__proto__", 1)).toBe(60);
    expect(throttle.take("constructor", 1)).toBeUndefined();
  });

  it("drops windows that have ended, so the names a visitor invents do not pile up", () => {
    const { clock, throttle } = setup();
    for (let name = 0; name < 50; name += 1) throttle.take(`name-${String(name)}`, 1);
    expect(throttle.size()).toBe(50);
    clock.advance(60_000);
    throttle.take("later", 1);
    expect(throttle.size()).toBe(1);
  });
});

describe("the limits the mock enforces", () => {
  it("are camis' defaults: 10 a minute for each group of credential routes, 60 for refreshes and 50 for an address", () => {
    expect(THROTTLE_PER_MINUTE).toEqual({
      "sign-in": 10,
      register: 10,
      recovery: 10,
      "password-reset": 10,
      "password-change": 10,
      refresh: 60,
    });
    expect(ADDRESS_THROTTLE_PER_MINUTE).toBe(50);
  });
});
