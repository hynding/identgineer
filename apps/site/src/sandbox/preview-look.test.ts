import { REGISTRY } from "@identgineer/variations";
import { describe, expect, it } from "vitest";
import {
  PRESET_WIDTHS,
  WIDTH_MAX,
  WIDTH_MIN,
  checkVariation,
  isWidth,
  parseWidth,
  shownVariation,
  variationChoices,
} from "./preview-look.ts";

describe("the preview's width", () => {
  it("is a whole number of CSS pixels from 240 to 2560, and every preset is one", () => {
    expect([WIDTH_MIN, WIDTH_MAX]).toEqual([240, 2560]);
    expect(PRESET_WIDTHS).toEqual([320, 390, 768, 1024, 1280]);
    for (const width of [240, 241, 320, 1999, 2559, 2560]) expect(isWidth(width)).toBe(true);
    for (const width of PRESET_WIDTHS) expect(isWidth(width)).toBe(true);
    for (const width of [239, 2561, 0, -320, 320.5, Number.NaN, Infinity, -Infinity]) {
      expect(isWidth(width)).toBe(false);
    }
    for (const value of ["320", null, undefined, true, {}, [320], 10n]) {
      expect(isWidth(value)).toBe(false);
    }
  });

  it("is read from text only as the address writes it: digits alone, no sign, no zero before them", () => {
    expect(parseWidth("320")).toBe(320);
    expect(parseWidth("240")).toBe(240);
    expect(parseWidth("2560")).toBe(2560);
    for (const text of [
      "",
      " ",
      "0320",
      " 320",
      "320 ",
      "320\n",
      "+320",
      "-320",
      "320.0",
      "3.2e2",
      "0x140",
      "٣٢٠",
      "３２０",
      "239",
      "2561",
      "0",
      "9".repeat(400),
      "320px",
      "fit",
      "__proto__",
    ]) {
      expect(parseWidth(text), JSON.stringify(text)).toBeUndefined();
    }
  });
});

describe("a preview variation as untrusted data", () => {
  it("is kept, in the registry's order, when each axis set is a value the registry has", () => {
    expect(checkVariation({})).toEqual({});
    expect(
      checkVariation({
        scheme: "dark",
        ux: "focus",
        layout: "bento",
        design: "glass",
        theme: "ember",
      }),
    ).toEqual({ theme: "ember", design: "glass", layout: "bento", ux: "focus", scheme: "dark" });
    expect(Object.keys(checkVariation({ scheme: "dark", theme: "ember" }) ?? {})).toEqual([
      "theme",
      "scheme",
    ]);
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["a list", [{ theme: "ember" }]],
    ["text", "ember"],
    ["a number", 7],
    ["a name the registry has not", { palette: "ember" }],
    ["a value of another axis", { theme: "glass" }],
    ["a value no axis has", { theme: "nope" }],
    ["a scheme that is not one", { scheme: "sepia" }],
    ["a value that is not text", { theme: 1 }],
    ["an object as a value", { theme: { id: "ember" } }],
    ["a name from Object.prototype", { toString: "ember" }],
    ["__proto__ as a name", JSON.parse('{"__proto__":"ember"}') as unknown],
    ["undefined as a value", { theme: undefined }],
    ["a value in another case", { theme: "Ember" }],
    ["a value with a space after it", { theme: "ember " }],
  ])("is refused whole for %s", (_what, input) => {
    expect(checkVariation(input)).toBeUndefined();
  });

  it("takes no value from the prototype of what it is given", () => {
    expect(checkVariation(Object.create({ theme: "ember" }) as unknown)).toEqual({});
  });
});

describe("the choices of the variation bar", () => {
  it("name every value the registry has, in its order, for each of the four axes and the scheme", () => {
    const choices = variationChoices();
    expect(choices.map((choice) => choice.key)).toEqual([
      "theme",
      "design",
      "layout",
      "ux",
      "scheme",
    ]);
    for (const key of ["theme", "design", "layout", "ux"] as const) {
      const choice = choices.find((candidate) => candidate.key === key);
      expect(choice?.options).toEqual(
        REGISTRY[key].variations.map((variation) => ({
          value: variation.id,
          label: variation.label,
        })),
      );
      expect(choice?.options).toHaveLength(8);
    }
    expect(choices.find((choice) => choice.key === "scheme")?.options).toEqual([
      { value: "system", label: "System" },
      { value: "light", label: "Light" },
      { value: "dark", label: "Dark" },
    ]);
  });

  it("each have a label that tells the preview's choice from the site's own Appearance control", () => {
    expect(variationChoices().map((choice) => choice.label)).toEqual([
      "Preview theme",
      "Preview design",
      "Preview layout",
      "Preview UX mode",
      "Preview scheme",
    ]);
  });
});

describe("the variation the preview shows", () => {
  const page = {
    theme: "aurora",
    design: "flat",
    layout: "top-bar",
    ux: "comfortable",
    scheme: "light",
  } as const;

  it("is the page's, whole, where the preview sets nothing", () => {
    expect(shownVariation(page, undefined)).toEqual(page);
    expect(shownVariation(page, {})).toEqual(page);
  });

  it("takes each axis the preview sets, and the page's for every other", () => {
    expect(shownVariation(page, { design: "glass", scheme: "system" })).toEqual({
      ...page,
      design: "glass",
      scheme: "system",
    });
  });

  it("does not change what it was given", () => {
    const override = { theme: "ember" } as const;
    shownVariation(page, override);
    expect(page.theme).toBe("aurora");
    expect(override).toEqual({ theme: "ember" });
  });
});
