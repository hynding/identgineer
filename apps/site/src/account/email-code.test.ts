import { describe, expect, it } from "vitest";
import { takeEmailCode } from "./email-code";

/** An address and a history that record what the page did to them, in order. */
function addressOf(search: string) {
  const calls: string[] = [];
  const location = { pathname: "/account/email/", search };
  const history = {
    replaceState: (_state: unknown, _unused: string, url: string) => {
      calls.push(url);
      location.search = new URL(url, "https://identgineer.example").search;
    },
  };
  return { location, history, calls };
}

// What the backends issue: 32 random bytes in base64url, without padding.
const CODE = "Qm9vay1rZWVwaW5nLWlzLWEtZmluZS1hcnQtX18tMTI";

describe("the code of a change of address's link", () => {
  it("is read from the address and taken out of it at once", () => {
    const { location, history, calls } = addressOf(`?code=${CODE}&utm_source=mail`);
    expect(takeEmailCode(location, history)).toEqual({ kind: "code", code: CODE });
    expect(calls).toEqual(["/account/email/"]);
    expect(location.search).toBe("");
  });

  it("is none, and the address is left alone, when there is no code", () => {
    const { location, history, calls } = addressOf("?utm_source=mail");
    expect(takeEmailCode(location, history)).toEqual({ kind: "none" });
    expect(calls).toEqual([]);
  });

  it.each([
    ["empty", "?code="],
    ["markup", "?code=%3Cb%3E"],
    ["one character short", `?code=${CODE.slice(1)}`],
    ["one character long", `?code=${CODE}A`],
    ["padded", `?code=${CODE}%3D`],
    ["a reset code", `?code=${"a".repeat(128)}`],
    ["given twice", `?code=${CODE}&code=${CODE}`],
  ])("is refused when it is %s, and still taken out of the address", (_, search) => {
    const { location, history, calls } = addressOf(search);
    expect(takeEmailCode(location, history)).toEqual({ kind: "invalid" });
    expect(calls).toEqual(["/account/email/"]);
  });
});
