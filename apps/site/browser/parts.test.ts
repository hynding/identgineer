import { describe, expect, it } from "vitest";
import { ENGINE_KEYS, PARTS, fitTag, partProblems } from "./parts";

describe("the browser suite's parts", () => {
  it("are each engine's fit sweep in six, by page, the narrow-window sweep of the examples in each engine, the axe sweep of the looks, the layouts and the rest", () => {
    expect(Object.keys(PARTS)).toEqual([
      "chromium-home",
      "chromium-identity",
      "chromium-2",
      "chromium-index",
      "chromium-component",
      "chromium-gallery",
      "no-calc-size-home",
      "no-calc-size-identity",
      "no-calc-size-2",
      "no-calc-size-index",
      "no-calc-size-component",
      "no-calc-size-gallery",
      "no-style-queries-home",
      "no-style-queries-identity",
      "no-style-queries-2",
      "no-style-queries-index",
      "no-style-queries-component",
      "no-style-queries-gallery",
      "examples-chromium-a",
      "examples-chromium-b",
      "examples-no-calc-size-a",
      "examples-no-calc-size-b",
      "examples-no-style-queries-a",
      "examples-no-style-queries-b",
      "tables-chromium-a",
      "tables-chromium-b",
      "tables-no-style-queries-a",
      "tables-no-style-queries-b",
      "axe-a",
      "axe-b",
      "layouts",
      "rest-1",
      "rest-2",
    ]);
    expect(PARTS["no-calc-size-identity"]).toEqual(["--grep", "@fit-no-calc-size-identity"]);
    expect(PARTS["no-calc-size-2"]).toEqual(["--grep", "@fit-no-calc-size-2"]);
    expect(PARTS["axe-b"]).toEqual(["--grep", "@axe-b"]);
    expect(PARTS["examples-no-calc-size-b"]).toEqual(["--grep", "@examples-no-calc-size-b"]);
    expect(PARTS.layouts).toEqual([
      "--grep-invert",
      "@fit-|@examples-|@tables-|@axe-",
      "layouts.browser",
    ]);
    expect(PARTS["rest-1"]).toEqual([
      "--grep-invert",
      "@fit-|@examples-|@tables-|@axe-",
      "/browser/(hydration|grids|reading|gallery|tables|rules|balance|navigation)",
    ]);
  });

  it("put the home page and the identity page each alone in each engine, the components' index and a component's page each alone, the gallery alone, and every other page second", () => {
    for (const engine of ENGINE_KEYS) {
      expect(fitTag(engine, "/")).toBe(`@fit-${engine}-home`);
      expect(fitTag(engine, "/identity/")).toBe(`@fit-${engine}-identity`);
      expect(fitTag(engine, "/components/")).toBe(`@fit-${engine}-index`);
      expect(fitTag(engine, "/components/idg-input/")).toBe(`@fit-${engine}-component`);
      expect(fitTag(engine, "/variations/")).toBe(`@fit-${engine}-gallery`);
      expect(fitTag(engine, "/docs/theming/")).toBe(`@fit-${engine}-2`);
      expect(fitTag(engine, "404")).toBe(`@fit-${engine}-2`);
    }
  });

  it("are right when they hold every test exactly once", () => {
    expect(partProblems(["a", "b", "c"], { one: ["a", "c"], two: ["b"] })).toEqual([]);
  });

  it("name a test in no part, in two parts, or in a part but not in the suite", () => {
    expect(partProblems(["a", "b", "c"], { one: ["a", "b", "x"], two: ["b"] })).toEqual([
      "x: in one, but not in the whole suite",
      "b: in one, two",
      "c: in no part",
    ]);
  });
});
