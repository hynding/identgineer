import { describe, expect, it } from "vitest";
import { GRID_STEPS, columnsFor, gridCss } from "./gallery-grid.ts";

/** The tiles left in the last row when `count` tiles are set `columns` to a row. */
function lastRow(count: number, columns: number): number {
  return count % columns === 0 ? columns : count % columns;
}

describe("the columns of a gallery's tiles", () => {
  it.each([
    [8, 4, 4],
    [8, 3, 2],
    [8, 2, 2],
    [10, 4, 2],
    [9, 3, 3],
    [9, 2, 1],
    [9, 4, 3],
    [6, 4, 3],
    [7, 4, 4],
    [5, 4, 3],
    [8, 1, 1],
  ])("for %i tiles where %i fit are %i", (count, fit, expected) => {
    expect(columnsFor(count, fit)).toBe(expected);
  });

  it("leave no short last row where the count divides into full rows of two or more", () => {
    for (let count = 4; count <= 40; count += 1) {
      for (let fit = 2; fit <= 4; fit += 1) {
        const divides = Array.from({ length: fit - 1 }, (_, at) => at + 2).some(
          (columns) => count % columns === 0,
        );
        if (!divides) continue;
        expect(count % columnsFor(count, fit), `${String(count)} in ${String(fit)}`).toBe(0);
      }
    }
  });

  it("never leave a last row of one tile where another count of columns avoids it", () => {
    for (let count = 2; count <= 40; count += 1) {
      for (let fit = 1; fit <= 4; fit += 1) {
        const columns = columnsFor(count, fit);
        expect(columns).toBeGreaterThanOrEqual(1);
        expect(columns).toBeLessThanOrEqual(fit);
        if (columns > 1)
          expect(lastRow(count, columns), `${String(count)} in ${String(fit)}`).toBeGreaterThan(1);
      }
    }
  });

  it("are written for every count at each width the grid steps at, one rule for each number of columns", () => {
    const css = gridCss(24);
    const blocks = css.split(/(?=@container)/);
    expect(blocks).toHaveLength(GRID_STEPS.length);
    GRID_STEPS.forEach(({ minimum, fit }, index) => {
      const block = blocks[index] ?? "";
      expect(block).toContain(`@container gallery (min-inline-size: ${String(minimum)}em)`);
      const rules = block.split("\n").filter((line) => line.includes("{") && !line.includes("@"));
      const columns = rules.map((rule) => /repeat\((\d+),/.exec(rule)?.[1]);
      expect(new Set(columns).size).toBe(rules.length);
      for (let count = 1; count <= 24; count += 1) {
        const naming = rules.filter((rule) => rule.includes(`[data-count="${String(count)}"]`));
        expect(naming, `${String(count)} at ${String(minimum)}em`).toHaveLength(1);
        expect(naming[0]).toContain(`repeat(${String(columnsFor(count, fit))},`);
        expect(naming[0]).toMatch(/^ {2}\.gallery-tiles:is\(/);
      }
    });
  });
});
