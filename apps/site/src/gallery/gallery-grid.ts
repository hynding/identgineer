/**
 * The widths, in em of the gallery's text, at which its tiles take another column, and how many
 * columns fit from there. A container query cannot read a token, so the widths are written out in
 * em, which follow the type scale: 26em holds two tiles of 12em and their gap.
 */
export const GRID_STEPS = [
  { minimum: 26, fit: 2 },
  { minimum: 40, fit: 3 },
  { minimum: 54, fit: 4 },
] as const;

/**
 * How many columns to set `count` tiles in where `fit` would fit: the most that fills every row,
 * of two or more (eight tiles are four to a row, or two; nine are three), and where no number does
 * (seven, five), as many as leave no last row of a single tile.
 */
export function columnsFor(count: number, fit: number): number {
  for (let columns = fit; columns >= 2; columns -= 1) {
    if (count % columns === 0) return columns;
  }
  const roomy = Array.from({ length: fit }, (_, index) => fit - index);
  return roomy.find((columns) => count % columns !== 1) ?? 1;
}

/**
 * The rules that set each tile list's columns from its own count, for every count up to `largest`:
 * a list says how many tiles it holds, and the grid is chosen for that number at each width, so
 * a value added to a registry needs no rule written for it. The counts given the same number of
 * columns at a width share one rule, which keeps the page's own stylesheet small.
 */
export function gridCss(largest: number): string {
  return GRID_STEPS.map(({ minimum, fit }) => {
    const countsBy = new Map<number, number[]>();
    for (let count = 1; count <= largest; count += 1) {
      const columns = columnsFor(count, fit);
      countsBy.set(columns, [...(countsBy.get(columns) ?? []), count]);
    }
    const rules = [...countsBy].map(
      ([columns, counts]) =>
        `  .gallery-tiles:is(${counts.map((count) => `[data-count="${String(count)}"]`).join(", ")}) { grid-template-columns: repeat(${String(columns)}, minmax(0, 1fr)); }`,
    );
    return `@container gallery (min-inline-size: ${String(minimum)}em) {\n${rules.join("\n")}\n}`;
  }).join("\n");
}
