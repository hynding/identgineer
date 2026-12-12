import { describe, expect, it } from "vitest";
import { randomIds, sequentialIds } from "./ids.ts";

describe("sequential identifiers", () => {
  it("count each kind on its own, so a test can name what it expects", () => {
    const ids = sequentialIds();
    expect([
      ids.next("access-token"),
      ids.next("access-token"),
      ids.next("session"),
      ids.next("refresh-secret"),
      ids.next("salt"),
      ids.next("reset-code"),
      ids.next("access-token"),
    ]).toEqual([
      "access-token-1",
      "access-token-2",
      "session-1",
      "refresh-secret-1",
      "salt-1",
      "CODE0001",
      "access-token-3",
    ]);
  });

  it("are the same in every run", () => {
    const first = sequentialIds();
    const second = sequentialIds();
    expect(first.next("session")).toBe(second.next("session"));
  });
});

describe("random identifiers", () => {
  const ids = randomIds();

  it("are 32 hexadecimal characters for a token, a session and a secret, and 16 for a salt", () => {
    expect(ids.next("access-token")).toMatch(/^[0-9a-f]{32}$/);
    expect(ids.next("session")).toMatch(/^[0-9a-f]{32}$/);
    expect(ids.next("refresh-secret")).toMatch(/^[0-9a-f]{32}$/);
    expect(ids.next("salt")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("make a reset code of eight characters a person can read out, without 0, O, 1, I or L", () => {
    for (let draw = 0; draw < 200; draw += 1) {
      expect(ids.next("reset-code")).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    }
  });

  it("do not repeat", () => {
    const seen = new Set<string>();
    for (let draw = 0; draw < 1000; draw += 1) seen.add(ids.next("access-token"));
    expect(seen.size).toBe(1000);
  });
});
