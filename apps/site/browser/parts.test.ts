import { describe, expect, it } from "vitest";
import { ENGINE_KEYS, PARTS, accountFitTag, fitTag, partProblems } from "./parts";

describe("the browser suite's parts", () => {
  it("are each engine's fit sweep in eight, by page, the narrow-window sweep of the examples in each engine, the axe sweep of the looks, the account's suites, the sandbox's sweep, its frame with scrollbars shown, its slot editor, its variation bar and its token inspector, the navigation's rows at every width, the identity demo, the tracking demo, the brand demo, the layouts and the rest", () => {
    expect(Object.keys(PARTS)).toEqual([
      "chromium-home",
      "chromium-identity",
      "chromium-2",
      "chromium-index",
      "chromium-component",
      "chromium-gallery",
      "chromium-account",
      "chromium-signed-in",
      "no-calc-size-home",
      "no-calc-size-identity",
      "no-calc-size-2",
      "no-calc-size-index",
      "no-calc-size-component",
      "no-calc-size-gallery",
      "no-calc-size-account",
      "no-calc-size-signed-in",
      "no-style-queries-home",
      "no-style-queries-identity",
      "no-style-queries-2",
      "no-style-queries-index",
      "no-style-queries-component",
      "no-style-queries-gallery",
      "no-style-queries-account",
      "no-style-queries-signed-in",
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
      "account",
      "sandbox",
      "sandbox-look",
      "sandbox-inspect",
      "sandbox-compare",
      "sandbox-bar-fit",
      "rows",
      "identity-demo",
      "tracking-demo",
      "brand-demo",
      "layouts",
      "rest-1",
      "rest-2",
    ]);
    expect(PARTS["no-calc-size-identity"]).toEqual(["--grep", "@fit-no-calc-size-identity"]);
    expect(PARTS["no-calc-size-2"]).toEqual(["--grep", "@fit-no-calc-size-2"]);
    expect(PARTS["axe-b"]).toEqual(["--grep", "@axe-b"]);
    expect(PARTS.account).toEqual(["--grep", "@account-"]);
    expect(PARTS.sandbox).toEqual([
      "--grep",
      "@sandbox-fit|@sandbox-height|@sandbox-snippets|@sandbox-slots",
    ]);
    expect(PARTS["sandbox-look"]).toEqual(["--grep", "@sandbox-look"]);
    expect(PARTS["sandbox-inspect"]).toEqual(["--grep", "@sandbox-inspect"]);
    expect(PARTS["sandbox-compare"]).toEqual(["--grep", "@sandbox-compare"]);
    expect(PARTS["sandbox-bar-fit"]).toEqual(["--grep", "@sandbox-bar-fit"]);
    expect(PARTS.rows).toEqual(["--grep", "@rows-sweep"]);
    expect(PARTS["identity-demo"]).toEqual(["--grep", "@identity-demo"]);
    expect(PARTS["tracking-demo"]).toEqual(["--grep", "@tracking-demo"]);
    expect(PARTS["brand-demo"]).toEqual(["--grep", "@brand-demo"]);
    expect(PARTS["no-style-queries-signed-in"]).toEqual([
      "--grep",
      "@fit-no-style-queries-signed-in",
    ]);
    expect(PARTS["examples-no-calc-size-b"]).toEqual(["--grep", "@examples-no-calc-size-b"]);
    expect(PARTS.layouts).toEqual([
      "--grep-invert",
      "@fit-|@examples-|@tables-|@axe-|@account-|@sandbox-fit|@sandbox-height|@sandbox-snippets|@sandbox-slots|@sandbox-look|@sandbox-inspect|@sandbox-compare|@sandbox-bar-fit|@rows-sweep|@identity-demo|@tracking-demo|@brand-demo",
      "layouts.browser",
    ]);
    expect(PARTS["rest-1"]).toEqual([
      "--grep-invert",
      "@fit-|@examples-|@tables-|@axe-|@account-|@sandbox-fit|@sandbox-height|@sandbox-snippets|@sandbox-slots|@sandbox-look|@sandbox-inspect|@sandbox-compare|@sandbox-bar-fit|@rows-sweep|@identity-demo|@tracking-demo|@brand-demo",
      "/browser/(navigation|gallery|tables|rules|balance)",
    ]);
  });

  it("put the home page and the identity page each alone in each engine, the components' index and a component's page each alone, the gallery alone, the account's pages together, the account's states with a backend together, and every other page second", () => {
    for (const engine of ENGINE_KEYS) {
      expect(fitTag(engine, "/")).toBe(`@fit-${engine}-home`);
      expect(fitTag(engine, "/identity/")).toBe(`@fit-${engine}-identity`);
      expect(fitTag(engine, "/components/")).toBe(`@fit-${engine}-index`);
      expect(fitTag(engine, "/components/idg-input/")).toBe(`@fit-${engine}-component`);
      expect(fitTag(engine, "/variations/")).toBe(`@fit-${engine}-gallery`);
      expect(fitTag(engine, "/docs/theming/")).toBe(`@fit-${engine}-2`);
      expect(fitTag(engine, "404")).toBe(`@fit-${engine}-2`);
      for (const path of [
        "/account/sign-in/",
        "/account/register/",
        "/account/reset/",
        "/account/",
        "/account/properties/",
        "/dashboard/",
      ]) {
        expect(fitTag(engine, path)).toBe(`@fit-${engine}-account`);
      }
      expect(accountFitTag(engine)).toBe(`@fit-${engine}-signed-in`);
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
