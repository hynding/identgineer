import { describe, expect, it } from "vitest";
import { TABLE_CARD_STEPS, tableCardsCss, tableClassOf } from "./table-cards.ts";

describe("the table cards", () => {
  it("name a class for every count of columns from two, five for any more", () => {
    expect([2, 3, 4, 5, 6, 9].map(tableClassOf)).toEqual([
      "table-cols-2",
      "table-cols-3",
      "table-cols-4",
      "table-cols-5",
      "table-cols-5",
      "table-cols-5",
    ]);
  });

  it("step to a wider box for each more column", () => {
    expect(TABLE_CARD_STEPS.map(({ columns }) => columns)).toEqual([2, 3, 4, 5]);
    const widths = TABLE_CARD_STEPS.map(({ em }) => em);
    expect(widths).toEqual([...widths].sort((a, b) => a - b));
  });

  it("are written as one rule set for each step, at the step's own width", () => {
    const css = tableCardsCss();
    const blocks = css.split("@container table").slice(1);
    expect(blocks).toHaveLength(TABLE_CARD_STEPS.length);
    const bodies = blocks.map((block, index) => {
      const step = TABLE_CARD_STEPS[index];
      expect(block.startsWith(` (max-inline-size: ${String(step?.em)}em) {`)).toBe(true);
      return block
        .replaceAll(`.table-cols-${String(step?.columns)}`, ".table")
        .replace(/^[^{]*/, "")
        .trim();
    });
    for (const body of bodies) expect(body).toBe(bodies[0]);
  });

  it("draw the header row off screen, not away, and the column's name before each cell", () => {
    const css = tableCardsCss();
    expect(css).toContain("clip-path: inset(50%)");
    expect(css).toContain("content: attr(data-label)");
    expect(css).not.toMatch(/display:\s*none/);
  });
});
