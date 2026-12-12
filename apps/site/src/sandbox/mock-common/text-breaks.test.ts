import { describe, expect, it } from "vitest";
import { splitAfter, timeOf } from "./text-breaks.ts";

describe("splitAfter", () => {
  it("cuts a text after each of the marks, keeping the marks and every character", () => {
    expect(splitAfter("visitor@mail.example.test", "@.")).toEqual([
      "visitor@",
      "mail.",
      "example.",
      "test",
    ]);
    expect(splitAfter("/api/ingest/events-batch", "/-")).toEqual([
      "/",
      "api/",
      "ingest/",
      "events-",
      "batch",
    ]);
  });

  it("gives the text whole when it has no mark, and nothing for no text", () => {
    expect(splitAfter("plain", "@.")).toEqual(["plain"]);
    expect(splitAfter("", "@.")).toEqual([]);
  });

  it("gives a run of marks as pieces of one mark each, so the pieces join into the text", () => {
    const pieces = splitAfter("a..b", ".");
    expect(pieces).toEqual(["a.", ".", "b"]);
    expect(pieces.join("")).toBe("a..b");
  });

  it("cuts only at the marks it is given, and not at a lone surrogate or a control character", () => {
    expect(splitAfter("a\ud800b\u0001c", "/")).toEqual(["a\ud800b\u0001c"]);
  });
});

describe("timeOf", () => {
  it("writes the time of day with seconds, and a plain space where the browser writes a no-break one", () => {
    const written = timeOf(Date.UTC(2026, 0, 1, 15, 4, 5));
    expect(written).not.toMatch(/[\u202f\u00a0]/);
    expect(written).toMatch(/\d{1,2}[:.]\d{2}[:.]\d{2}/);
  });
});
