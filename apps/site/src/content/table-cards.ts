/**
 * The widths, in em of the table's own text, below which a table of so many columns is drawn as a
 * card for each row, and what each width is: the widest of any table of the reference with that many
 * columns needs (a column holds a name, a type or a value that is not broken, and the rest wraps),
 * in the widest face of any look (the terminal theme's monospace) and the roomiest UX mode, with
 * two ems over. A container query cannot read a token, so the widths are written out, in em, which
 * follow the type scale.
 *
 * The five-column step has less over: the widest of those tables needs 46.8em in the roomiest mode's
 * widest face, and 46.4em is a little under the 46.5em the reading column has at 1440px, where the
 * table is a table in the site's own look. In no look at which the column has more than that does
 * the table need more (the sweep of every table in every look reads it).
 */
export const TABLE_CARD_STEPS = [
  { columns: 2, em: 25.5 },
  { columns: 3, em: 30.5 },
  { columns: 4, em: 39 },
  { columns: 5, em: 46.4 },
] as const;

const LARGEST = TABLE_CARD_STEPS[TABLE_CARD_STEPS.length - 1]?.columns ?? 5;

/** The class that tells the stylesheet how many columns a table has, five for any more. */
export function tableClassOf(columns: number): string {
  return `table-cols-${String(Math.min(columns, LARGEST))}`;
}

/** The rules of one count of columns, which differ from another's only by the class. */
function cardRules(table: string): string {
  return `  ${table},
  ${table} :is(thead, tbody, tr, th, td) {
    display: block;
  }

  ${table} thead {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  ${table} tbody tr {
    margin-block-end: var(--idg-space-s);
    padding: var(--idg-space-2xs) var(--idg-space-s);
    border: var(--idg-border-width) var(--idg-border-style) var(--idg-color-border);
    border-radius: var(--idg-radius-m);
  }

  ${table} td {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--idg-space-3xs);
    padding-inline: 0;
    overflow-wrap: break-word;
  }

  /* A card is as wide as its box, so a name wraps at the places it offers rather than push it. */
  ${table} td:first-child > a {
    white-space: normal;
  }

  ${table} td:first-child > a wbr {
    display: inline;
  }

  ${table} td:last-child {
    border-block-end: 0;
  }

  ${table} td::before {
    content: attr(data-label);
    /* The label is drawn for the eye; the cell's name is its own text, so a reader is not told the
       column's name before every cell. An engine that does not know the alternative text keeps
       the line above. */
    content: attr(data-label) / "";
    color: var(--idg-color-text-muted);
    font-size: var(--idg-font-size-s);
    font-weight: var(--idg-font-weight-semibold);
  }`;
}

/**
 * The rules that draw a table as cards where its box is narrower than its columns need, for each
 * count of columns: a card for each row, the column's name before each cell and the header row kept
 * for a reader who has no use for the card's look. The cells keep their table roles (the renderer
 * writes them), so a screen reader still reads a table. The counts' rules are the same but for the
 * width they begin at, so one rule set is written for all of them.
 */
export function tableCardsCss(): string {
  return TABLE_CARD_STEPS.map(
    ({ columns, em }) =>
      `@container table (max-inline-size: ${String(em)}em) {\n${cardRules(`.table-cols-${String(columns)}`)}\n}`,
  ).join("\n\n");
}
