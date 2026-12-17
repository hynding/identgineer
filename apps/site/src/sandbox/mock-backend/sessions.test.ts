import { createManualClock } from "@identgineer/identity/testing";
import { describe, expect, it } from "vitest";
import { sequentialIds } from "./ids.ts";
import { ACCESS_TOKEN_SECONDS, SESSIONS_PER_ACCOUNT } from "./limits.ts";
import { createSessions } from "./sessions.ts";
import { START } from "./test-support.ts";

const setup = () => {
  const clock = createManualClock(START);
  return { clock, sessions: createSessions({ clock, ids: sequentialIds() }) };
};

const here = { deviceName: "This browser", loginAt: START };

/**
 * How many session records the store still holds, the replaced ones included: what the limit
 * bounds. The ids count up (`session-1`, …), so every id it can have made is asked about.
 */
const recordsHeld = (sessions: ReturnType<typeof createSessions>, made: number): number =>
  Array.from({ length: made }, (_, index) => `session-${String(index + 1)}`).filter((id) =>
    sessions.exists(id),
  ).length;

describe("what the sessions keep", () => {
  it("drops the access tokens that ran out when the next one is issued", () => {
    const { clock, sessions } = setup();
    for (let n = 0; n < 5; n += 1) sessions.open(1, here);
    expect(sessions.heldAccessTokens()).toBe(5);
    clock.advance(ACCESS_TOKEN_SECONDS * 1000);
    sessions.open(1, here);
    expect(sessions.heldAccessTokens()).toBe(1);
  });

  it("holds at most the stated number of sessions for an account, the oldest dropped with their access tokens", () => {
    const { sessions } = setup();
    const opened = Array.from({ length: SESSIONS_PER_ACCOUNT + 3 }, () => sessions.open(1, here));
    expect(sessions.of(1)).toHaveLength(SESSIONS_PER_ACCOUNT);
    expect(sessions.verify(opened[0]?.jwt ?? "")).toBeUndefined();
    expect(sessions.verify(opened[2]?.jwt ?? "")).toBeUndefined();
    expect(sessions.verify(opened[3]?.jwt ?? "")).toBeDefined();
    expect(sessions.rotate(opened[0]?.refreshToken ?? "")).toBeUndefined();
  });

  it("does not count another account's sessions", () => {
    const { sessions } = setup();
    for (let n = 0; n < SESSIONS_PER_ACCOUNT; n += 1) sessions.open(1, here);
    sessions.open(2, here);
    expect(sessions.of(1)).toHaveLength(SESSIONS_PER_ACCOUNT);
    expect(sessions.of(2)).toHaveLength(1);
  });

  it("drops the sessions a refresh replaced before it drops one in use, so a long visit stays signed in", () => {
    const { sessions } = setup();
    const other = sessions.open(1, here);
    let tokens = sessions.open(1, here);
    for (let n = 0; n < SESSIONS_PER_ACCOUNT * 3; n += 1) {
      const next = sessions.rotate(tokens.refreshToken);
      if (next === undefined) throw new Error("the refresh was refused");
      tokens = next;
    }
    expect(sessions.of(1)).toHaveLength(2);
    expect(sessions.verify(other.jwt)).toBeDefined();
    expect(sessions.verify(tokens.jwt)).toBeDefined();
  });

  it("moves the access tokens of a refreshed session to its successor before it prunes, so a refresh at the limit costs the device nothing", () => {
    const { sessions } = setup();
    const opened = Array.from({ length: SESSIONS_PER_ACCOUNT }, () => sessions.open(1, here));
    const last = opened.at(-1);
    const next = sessions.rotate(last?.refreshToken ?? "");
    expect(sessions.verify(last?.jwt ?? "")).toBeDefined();
    expect(sessions.verify(next?.jwt ?? "")).toBeDefined();
    expect(sessions.of(1)).toHaveLength(SESSIONS_PER_ACCOUNT);
  });

  it("says whether an account has room for another session", () => {
    const { sessions } = setup();
    for (let n = 0; n < SESSIONS_PER_ACCOUNT - 1; n += 1) sessions.open(1, here);
    expect(sessions.hasRoom(1)).toBe(true);
    sessions.open(1, here);
    expect(sessions.hasRoom(1)).toBe(false);
    expect(sessions.hasRoom(2)).toBe(true);
  });

  it("keeps the records of an account, replaced ones included, to the limit through any number of refreshes at the limit", () => {
    const { sessions } = setup();
    for (let n = 0; n < SESSIONS_PER_ACCOUNT - 1; n += 1) sessions.open(1, here);
    let tokens = sessions.open(1, here);
    for (let n = 0; n < 25; n += 1) {
      tokens = sessions.rotate(tokens.refreshToken) ?? tokens;
      expect(recordsHeld(sessions, 100)).toBeLessThanOrEqual(SESSIONS_PER_ACCOUNT);
    }
    expect(sessions.of(1)).toHaveLength(SESSIONS_PER_ACCOUNT);
    expect(sessions.verify(tokens.jwt)).toBeDefined();
  });

  it("has room while the listed sessions are fewer than the limit, whatever replaced records it still holds", () => {
    const { sessions } = setup();
    let tokens = sessions.open(1, here);
    for (let n = 0; n < SESSIONS_PER_ACCOUNT - 2; n += 1) sessions.open(1, here);
    for (let n = 0; n < 4; n += 1) tokens = sessions.rotate(tokens.refreshToken) ?? tokens;
    expect(sessions.of(1)).toHaveLength(SESSIONS_PER_ACCOUNT - 1);
    expect(recordsHeld(sessions, 100)).toBe(SESSIONS_PER_ACCOUNT);
    expect(sessions.hasRoom(1)).toBe(true);
  });
});
