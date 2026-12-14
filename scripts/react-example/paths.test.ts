import { describe, expect, it } from "vitest";
import { DEFAULT_EXAMPLE_PORT, examplePort } from "./paths.ts";

describe("examplePort", () => {
  it("is 5775 unless the environment names another", () => {
    expect(DEFAULT_EXAMPLE_PORT).toBe(5775);
    expect(examplePort({})).toBe(5775);
    expect(examplePort({ REACT_EXAMPLE_PORT: "" })).toBe(5775);
  });

  it("takes REACT_EXAMPLE_PORT", () => {
    expect(examplePort({ REACT_EXAMPLE_PORT: "6123" })).toBe(6123);
  });

  it.each(["abc", "0", "-1", "65536", "80.5", "5775 "])("refuses %j, naming the variable", (v) => {
    expect(() => examplePort({ REACT_EXAMPLE_PORT: v })).toThrow(/REACT_EXAMPLE_PORT/);
  });
});
