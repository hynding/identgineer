import { describe, expect, it } from "vitest";
import { readableColours } from "./readable-colours";

describe("sRGB colours as the browser computes them, in a form to read", () => {
  it("turn color(srgb r g b) into rgb(R G B) with whole numbers, rounding as a colour is", () => {
    expect(readableColours("color(srgb 0.109804 0.0705882 0.0627451)")).toBe("rgb(28 18 16)");
    expect(readableColours("color(srgb 1 1 1)")).toBe("rgb(255 255 255)");
    expect(readableColours("color(srgb 0 0 0)")).toBe("rgb(0 0 0)");
    expect(readableColours("color(srgb 0.5 0.5 0.5)")).toBe("rgb(128 128 128)");
  });

  it("keep the alpha, to at most three decimals and without trailing zeros", () => {
    expect(readableColours("color(srgb 0.92549 0.921569 1 / 0.4)")).toBe("rgb(236 235 255 / 0.4)");
    expect(readableColours("color(srgb 1 0 0 / 0.123456)")).toBe("rgb(255 0 0 / 0.123)");
    expect(readableColours("color(srgb 1 0 0 / 0.5000)")).toBe("rgb(255 0 0 / 0.5)");
    expect(readableColours("color(srgb 1 0 0 / 1)")).toBe("rgb(255 0 0 / 1)");
  });

  it("are converted wherever they stand in a shadow list or a gradient, and the rest is left as it is", () => {
    expect(
      readableColours(
        "color(srgb 0.92549 0.921569 1 / 0.4) 4px 4px 0px 0px, color(srgb 0.92549 0.921569 1 / 0.18) 12px 12px 0px 0px",
      ),
    ).toBe("rgb(236 235 255 / 0.4) 4px 4px 0px 0px, rgb(236 235 255 / 0.18) 12px 12px 0px 0px");
    expect(
      readableColours(
        "linear-gradient(135deg, color(srgb 0.078 0.72 0.65) 0%, rgb(79, 70, 229) 100%)",
      ),
    ).toBe("linear-gradient(135deg, rgb(20 184 166) 0%, rgb(79 70 229) 100%)");
  });

  it("write the browser's own rgb() and rgba() of commas in the same form, so one notation is shown", () => {
    expect(readableColours("rgb(236, 235, 255)")).toBe("rgb(236 235 255)");
    expect(readableColours("rgba(255, 255, 255, 0.22)")).toBe("rgb(255 255 255 / 0.22)");
    expect(readableColours("rgba(0, 0, 0, 0)")).toBe("rgb(0 0 0 / 0)");
    expect(
      readableColours("rgba(28, 18, 16, 0.6) 0px 1px 2px 0px, rgb(1, 2, 3) 0px 0px 0px 1px"),
    ).toBe("rgb(28 18 16 / 0.6) 0px 1px 2px 0px, rgb(1 2 3) 0px 0px 0px 1px");
  });

  it("leave another colour space, and a colour by name, as they are", () => {
    for (const text of [
      "color(display-p3 0.1 0.2 0.3)",
      "oklch(0.7 0.1 200)",
      "lab(50 20 30)",
      "rgb(236 235 255)",
      "transparent",
      "1rem",
      "",
    ]) {
      expect(readableColours(text), text).toBe(text);
    }
  });

  it("clamp what is out of range, as a colour is when it is drawn", () => {
    expect(readableColours("color(srgb 1.2 -0.1 0.5)")).toBe("rgb(255 0 128)");
  });
});
