import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The browser's own text size, at which the floor holds the heading. */
const ROOT_PX = 16;

const SITE_CSS = readFileSync(new URL("./site.css", import.meta.url), "utf8");
const PRIMITIVES = JSON.parse(
  readFileSync(
    new URL("../../node_modules/@identgineer/tokens/src/tokens/primitive.json", import.meta.url),
    "utf8",
  ),
) as { font: { size: Record<string, { $value: string }> } };

/** The four numbers of a `clamp(a, b + cvw, d)` in a unit, or undefined if it is not one. */
function clampNumbers(text: string, unit: string): number[] | undefined {
  const number = `(-?[\\d.]+)${unit}`;
  const match = new RegExp(
    `clamp\\(\\s*${number},\\s*${number}\\s*\\+\\s*(-?[\\d.]+)vw,\\s*${number}\\s*\\)`,
  ).exec(text);
  return match?.slice(1).map(Number);
}

describe("the page heading's floor", () => {
  // The floor is step 5 as it is at the browser's own size, written in px because a rem there is
  // the larger text size the floor answers.
  it("is the step 5 token at a 16px rem, number for number", () => {
    const token = PRIMITIVES.font.size["step-5"]?.$value ?? "";
    const [min, base, slope, max] = clampNumbers(token, "rem") ?? [];
    const floor = clampNumbers(SITE_CSS, "px");
    expect(floor, "the floor's clamp() in site.css").toBeDefined();
    expect(floor?.map((value) => Number(value.toFixed(3)))).toEqual(
      [(min ?? NaN) * ROOT_PX, (base ?? NaN) * ROOT_PX, slope, (max ?? NaN) * ROOT_PX].map(
        (value) => Number((value ?? NaN).toFixed(3)),
      ),
    );
  });
});
