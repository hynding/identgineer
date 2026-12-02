import { describe, expect, it } from "vitest";
import { takeResetCode } from "./reset-code";

/** An address and a history that record what the page did to them, in order. */
function addressOf(search: string, hash = "") {
  const calls: string[] = [];
  const location = { pathname: "/account/reset/", search, hash };
  const history = {
    replaceState: (_state: unknown, _unused: string, url: string) => {
      calls.push(url);
      location.search = new URL(url, "https://identgineer.example").search;
      location.hash = new URL(url, "https://identgineer.example").hash;
    },
  };
  return { location, history, calls };
}

const CODE = "a3f1c9e0b7d24f6a8c1e5b9d3f7a2c6e";

describe("the code of a reset link", () => {
  it("is read from the address and taken out of it at once, with everything else after the path", () => {
    const { location, history, calls } = addressOf(`?code=${CODE}&utm_source=mail`, "#top");
    expect(takeResetCode(location, history)).toEqual({ kind: "code", code: CODE });
    expect(calls).toEqual(["/account/reset/"]);
    expect(location.search).toBe("");
    expect(location.hash).toBe("");
  });

  it("is none, and the address is left alone, when there is no code", () => {
    const { location, history, calls } = addressOf("");
    expect(takeResetCode(location, history)).toEqual({ kind: "none" });
    expect(calls).toEqual([]);
    const other = addressOf("?utm_source=mail");
    expect(takeResetCode(other.location, other.history)).toEqual({ kind: "none" });
    expect(other.calls).toEqual([]);
  });

  it.each([
    ["empty", "?code="],
    ["markup", "?code=%3Cscript%3Ealert(1)%3C%2Fscript%3E"],
    ["a space", "?code=abc%20def"],
    ["a control character", "?code=abc%0Adef"],
    ["a direction mark", "?code=abc%E2%80%AEdef"],
    ["too long", `?code=${"a".repeat(513)}`],
    ["given twice", `?code=${CODE}&code=${CODE}`],
  ])("is refused when it is %s, and still taken out of the address", (_, search) => {
    const { location, history, calls } = addressOf(search);
    expect(takeResetCode(location, history)).toEqual({ kind: "invalid" });
    expect(calls).toEqual(["/account/reset/"]);
  });

  it("takes the longest code the identity client sends", () => {
    const longest = "A-_9".repeat(128);
    const { location, history } = addressOf(`?code=${longest}`);
    expect(takeResetCode(location, history)).toEqual({ kind: "code", code: longest });
  });
});
