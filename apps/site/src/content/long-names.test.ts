import { describe, expect, it } from "vitest";
import { wrapParts } from "./long-names.ts";

describe("where text may wrap inside a long name", () => {
  it("cuts a long name between its parts, and leaves short words and the spaces whole", () => {
    expect(wrapParts("the token source @identgineer/brand emits")).toEqual([
      "the token source @identgineer/",
      "brand emits",
    ]);
    expect(wrapParts("Set IDENTGINEER_BACKEND_URL or src/content/pages/home.md now")).toEqual([
      "Set IDENTGINEER_",
      "BACKEND_",
      "URL or src/",
      "content/",
      "pages/",
      "home.",
      "md now",
    ]);
  });

  it("cuts inside camelCase and a type, never inside a short name or an arrow", () => {
    expect(wrapParts("formAssociatedCallback returns Promise<HTMLElement|undefined>")).toEqual([
      "form",
      "Associated",
      "Callback returns Promise<",
      "HTMLElement|",
      "undefined",
      ">",
    ]);
    expect(wrapParts("a/b and componentOnReady and idg-button")).toEqual([
      "a/b and componentOnReady and idg-button",
    ]);
    expect(wrapParts("(value)=>string|undefined")).toEqual(["(value)=>", "string|", "undefined"]);
  });

  it("gives the text back whole when joined", () => {
    const text = "  https://example.com/a/long/path  and   more ";
    expect(wrapParts(text).join("")).toBe(text);
  });
});
