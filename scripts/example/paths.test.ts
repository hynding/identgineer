import { describe, expect, it } from "vitest";
import { examplePort, exampleWork } from "./paths.ts";

describe("examplePort", () => {
  it("is 5775 for React and 5776 for Vue unless the environment names another", () => {
    expect(examplePort("react", {})).toBe(5775);
    expect(examplePort("react", { REACT_EXAMPLE_PORT: "" })).toBe(5775);
    expect(examplePort("vue", {})).toBe(5776);
  });

  it("takes the variable of its own framework, and not the other's", () => {
    expect(examplePort("react", { REACT_EXAMPLE_PORT: "6123" })).toBe(6123);
    expect(examplePort("vue", { VUE_EXAMPLE_PORT: "6075" })).toBe(6075);
    expect(examplePort("vue", { REACT_EXAMPLE_PORT: "6123" })).toBe(5776);
  });

  it.each(["abc", "0", "-1", "65536", "80.5", "5775 "])("refuses %j, naming the variable", (v) => {
    expect(() => examplePort("react", { REACT_EXAMPLE_PORT: v })).toThrow(/REACT_EXAMPLE_PORT/);
    expect(() => examplePort("vue", { VUE_EXAMPLE_PORT: v })).toThrow(/VUE_EXAMPLE_PORT/);
  });
});

describe("exampleWork", () => {
  it("is a folder of the system's temporary one for each framework and variant, unless the environment names it", () => {
    expect(exampleWork("react", "19", {})).toMatch(/identgineer-react-example-19$/);
    expect(exampleWork("vue", "3.5.42", {})).toMatch(/identgineer-vue-example-3\.5\.42$/);
    expect(exampleWork("vue", "3.5.47", { VUE_EXAMPLE_WORK: "/somewhere" })).toBe("/somewhere");
    expect(exampleWork("react", "19", { VUE_EXAMPLE_WORK: "/somewhere" })).toMatch(
      /identgineer-react-example-19$/,
    );
  });
});
