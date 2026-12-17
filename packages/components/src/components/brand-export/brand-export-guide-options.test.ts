import { describe, expect, it } from "vitest";
import { guideOptionsToWrite } from "./brand-export-guide-options";

describe("guideOptionsToWrite", () => {
  it("passes options with a language tag, or with none, as they are", () => {
    const options = { lang: "fr-CA", fileLabels: { about: "Notre charte." } };
    expect(guideOptionsToWrite(options)).toEqual(options);
    const unnamed = { labels: { logoHeading: "Logo" } };
    expect(guideOptionsToWrite(unnamed)).toBe(unnamed);
  });

  it("leaves out a language that is not a language tag, so the guide is written in its default", () => {
    for (const lang of ["not a tag!", "", "en_GB", 42, null]) {
      expect(guideOptionsToWrite({ lang, fileLabels: { about: "x" } })).toEqual({
        fileLabels: { about: "x" },
      });
    }
  });

  it("reads the language once, and no option an object inherits", () => {
    let reads = 0;
    const options = {
      get lang() {
        reads += 1;
        return "not a tag!";
      },
    };
    expect(guideOptionsToWrite(options)).toEqual({});
    expect(reads).toBe(1);
    let asked = 0;
    const changing = {
      get lang() {
        asked += 1;
        return asked === 1 ? "fr" : "not a tag!";
      },
    };
    // The language checked is the one written: the writer is not left to read it again.
    const written = guideOptionsToWrite(changing);
    expect(written?.lang).toBe("fr");
    expect(written?.lang).toBe("fr");
    expect(asked).toBe(1);
    const inherited = Object.create({ lang: "not a tag!" }) as object;
    expect(guideOptionsToWrite(inherited)).toBe(inherited);
  });

  it("gives nothing for options that are not an object", () => {
    for (const options of [undefined, null, "fr", 42]) {
      expect(guideOptionsToWrite(options)).toBeUndefined();
    }
  });
});
