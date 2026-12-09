import {
  Component,
  Element,
  Event,
  h,
  Listen,
  Prop,
  State,
  Watch,
  type EventEmitter,
} from "@stencil/core";
import { reflectLabelledBy } from "../../utils/aria-reflection";
import { safeCssLength } from "../../utils/css-length";
import { oneOf } from "../../utils/choice";
import { deepActiveElement, isWithin } from "../../utils/focus";
import { adoptStyles, type StyleRoot } from "../../utils/light-styles";
import { sortedRowOrder, type SortDirection } from "../../utils/sort-rows";
import {
  addSortButton,
  bodyGroups,
  captionOf,
  columnIndex,
  hasSortButton,
  hasSpanningCells,
  removeSortButton,
  rowsOf,
  slottedTable,
  sortKeyOf,
  sortValueOf,
  sortableHeaders,
  textOf,
} from "./table-dom";
import { SORT_DIRECTIONS, type TableSortDetail } from "./table-options";
import { tableSheet } from "./table-light-styles";

/**
 * Wraps a native `<table>` that you slot in, so the table keeps its own semantics (caption,
 * header cells, row and column relations) and the component adds what a table needs around it: a
 * surface drawn in the design language, a scroll region that is reachable by keyboard and named
 * when the table is wider than the page, a sticky header, stripes, density from the UX mode, and
 * sortable column headers.
 *
 * The cells are the page's own, so a shadow root cannot style them. The component adopts a
 * constructable stylesheet into the document or shadow root the table lives in, scoped to
 * `idg-table > table` and in a cascade layer so the page's own CSS wins. A browser without
 * constructable stylesheets shows the table unstyled.
 *
 * A header cell with `data-sortable` becomes a sort button. Its value is the column's key, or
 * empty to use the column's position. A cell sorts by its `data-sort-value`, or else its text.
 *
 * @slot - A native `<table>`, with a `<caption>` to name it.
 * @part scroller - The scroll region that holds the table.
 * @a11yRole Wraps a native `table` you slot in, which keeps its own semantics (caption, header
 *   cells, scope). The scroll area is a `role="region"` only while the table is wider or taller
 *   than it.
 * @a11yKeyboard While the table scrolls, the region is a tab stop (`tabindex` 0) that the arrow
 *   keys scroll. A header marked `data-sortable` gets a native sort button: Tab reaches it, Enter
 *   or Space sorts. While `busy` the sort buttons are `aria-disabled`.
 * @a11yName The table is named by its `caption`, or by `label` when the region needs another name.
 *   A sorted header has `aria-sort`, and each sort is announced through a polite `role="status"`
 *   (`sort-status`, `sort-ascending-label`, `sort-descending-label`).
 * @a11yAuthor Always give the table a `<caption>` and use `<th scope>`. Translate the three sort
 *   texts. Do not use a table for layout.
 */
@Component({
  tag: "idg-table",
  styleUrls: ["../../styles/visually-hidden.css", "../../styles/focus-ring.css", "table.css"],
  shadow: true,
})
export class IdgTable {
  @Element() host!: HTMLElement;

  /** The scroll region's accessible name, when the table is wider than the page. The caption is used without it. */
  @Prop() label?: string;

  /** Keeps the header in view while the rows scroll. It needs `maxHeight`, as the rows scroll in the region. */
  @Prop({ attribute: "sticky-header", reflect: true }) stickyHeader = false;

  /** Shades every other row. */
  @Prop({ reflect: true }) striped = false;

  /** The tallest the region grows before its rows scroll, as a length such as `24rem`. */
  @Prop({ attribute: "max-height" }) maxHeight?: string;

  /** The narrowest the table is drawn before it scrolls sideways, as a length such as `40rem`. */
  @Prop({ attribute: "min-width" }) minWidth?: string;

  /** The key of the column the rows are sorted by. Empty leaves them in their original order. */
  @Prop({ mutable: true, reflect: true, attribute: "sort-key" }) sortKey = "";

  /** The direction of the sort. */
  @Prop({ mutable: true, reflect: true, attribute: "sort-direction" })
  sortDirection: SortDirection = "ascending";

  /**
   * For when you sort the rows yourself, such as on a server. A press only reports `idgSort` with
   * the sort it asks for; the sort that is marked and announced is the one you set in `sortKey` and
   * `sortDirection`, so a header never shows an order the rows are not in.
   */
  @Prop({ attribute: "manual-sort" }) manualSort = false;

  /**
   * Whether the owner of the rows is busy, such as while it fetches a sorted page. The sort buttons
   * are marked `aria-disabled` and presses on them do nothing and say nothing.
   */
  @Prop({ reflect: true }) busy = false;

  /** Announced after a sort, where `{column}` is the column and `{direction}` is ascending or descending. */
  @Prop({ attribute: "sort-status" }) sortStatus = "Sorted by {column}, {direction}";

  /** The word for an ascending sort in the announcement. Translate it with `sortStatus`. */
  @Prop({ attribute: "sort-ascending-label" }) sortAscendingLabel = "ascending";

  /** The word for a descending sort in the announcement. Translate it with `sortStatus`. */
  @Prop({ attribute: "sort-descending-label" }) sortDescendingLabel = "descending";

  /** Fires when the user chooses a column to sort by, and not when `sortKey` is set from script. */
  @Event() idgSort!: EventEmitter<TableSortDetail>;

  @State() private scrollable = false;
  @State() private status = "";

  private scroller?: HTMLElement;
  private releaseStyles?: () => void;
  private mutationObserver?: MutationObserver;
  private sizeObserver?: ResizeObserver;
  private loaded = false;
  // Rows are numbered in the order they were first seen, so the original order can be restored.
  private readonly rowOrder = new WeakMap<Element, number>();
  private rowCount = 0;

  connectedCallback(): void {
    this.adoptStyles();
    this.watchTable();
    if (!this.loaded) return;
    // The table may have changed while it was out of the page, with nobody watching.
    this.refresh();
    this.watchSize();
  }

  disconnectedCallback(): void {
    this.releaseStyles?.();
    this.releaseStyles = undefined;
    this.mutationObserver?.disconnect();
    this.mutationObserver = undefined;
    this.sizeObserver?.disconnect();
    this.sizeObserver = undefined;
  }

  componentDidLoad(): void {
    this.loaded = true;
    this.refresh();
    this.watchSize();
  }

  componentDidRender(): void {
    this.syncScroller();
  }

  @Watch("sortKey")
  @Watch("sortDirection")
  @Watch("manualSort")
  @Watch("busy")
  sortChanged(): void {
    this.refresh();
  }

  // The words after a sort, said politely when the region's text changes.
  private statusFor(key: string, direction: SortDirection): string {
    const table = slottedTable(this.host);
    const header = table
      ? sortableHeaders(table).find((cell) => sortKeyOf(cell) === key)
      : undefined;
    if (!header) return "";
    return this.sortStatus
      .split("{column}")
      .join(textOf(header).trim())
      .split("{direction}")
      .join(direction === "ascending" ? this.sortAscendingLabel : this.sortDescendingLabel);
  }

  // With manual-sort the owner's `sortKey` is what is said, whoever changed it.
  @Watch("sortKey")
  @Watch("sortDirection")
  ownerSorted(): void {
    if (!this.manualSort) return;
    if (this.sortKey === "") {
      this.status = "";
      return;
    }
    this.status = this.statusFor(
      this.sortKey,
      oneOf(SORT_DIRECTIONS, this.sortDirection, "ascending"),
    );
  }

  @Listen("click")
  handleClick(event: MouseEvent): void {
    const button = (event.target as Element).closest("button.idg-table-sort");
    const header = button?.parentElement;
    const table = slottedTable(this.host);
    // A table nested in a cell has sort buttons of its own, which this table does not answer to.
    if (!button || !header || !table?.contains(button) || button.closest("table") !== table) return;
    if (this.busy) return;
    const key = sortKeyOf(header);
    const direction: SortDirection =
      this.sortKey === key && this.sortDirection === "ascending" ? "descending" : "ascending";
    if (!this.manualSort) {
      this.sortKey = key;
      this.sortDirection = direction;
      this.status = this.statusFor(key, direction);
    }
    this.idgSort.emit({ key, direction });
  }

  // The cells are the page's, out of reach of this shadow root, so the stylesheet for them is
  // adopted into the tree the table is in. It is adopted again if the table is moved elsewhere.
  private adoptStyles(): void {
    this.releaseStyles?.();
    this.releaseStyles = undefined;
    const sheet = tableSheet();
    const root = this.host.getRootNode();
    if (sheet && "adoptedStyleSheets" in root) {
      this.releaseStyles = adoptStyles(root as unknown as StyleRoot, sheet);
    }
  }

  private watchTable(): void {
    this.mutationObserver?.disconnect();
    if (typeof MutationObserver === "undefined") return;
    this.mutationObserver = new MutationObserver((records) => {
      if (records.some((record) => this.concernsTable(record.target))) this.refresh();
    });
    this.observeTable();
  }

  private observeTable(): void {
    this.mutationObserver?.observe(this.host, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["rowspan", "colspan"],
    });
  }

  // What happens inside a table nested in a cell is that table's own business, and its own
  // component looks after it.
  private concernsTable(target: Node): boolean {
    if (target === this.host) return true;
    const element = target.nodeType === 1 ? (target as Element) : target.parentElement;
    const owner = element?.closest("table");
    return owner === slottedTable(this.host);
  }

  // Everything this component writes to its table is written with the observer disconnected, so
  // that its own changes, or those of a nested table's component, can never wake it again.
  private quietly(write: () => void): void {
    const observer = this.mutationObserver;
    observer?.disconnect();
    const queued: (() => void)[] = [];
    try {
      write();
    } finally {
      queued.push(...this.focusAfterWrite);
      this.focusAfterWrite.length = 0;
      if (observer) this.observeTable();
    }
    // Focusing runs the page's focus handlers, which may change the table, so it is done once the
    // observer is watching again, and only for a write that succeeded.
    for (const focus of queued) focus();
  }

  private readonly focusAfterWrite: (() => void)[] = [];

  private watchSize(): void {
    this.sizeObserver?.disconnect();
    this.sizeObserver = undefined;
    if (typeof ResizeObserver === "undefined" || !this.scroller) return;
    this.sizeObserver = new ResizeObserver(() => {
      this.measure();
    });
    this.sizeObserver.observe(this.scroller);
    const table = slottedTable(this.host);
    if (table) this.sizeObserver.observe(table);
    this.measure();
  }

  // A scroll area is reachable and named only while there is something to scroll, since an area
  // that does not scroll is not a region worth a stop.
  private measure(): void {
    const scroller = this.scroller;
    if (!scroller) return;
    const next =
      scroller.scrollWidth > scroller.clientWidth + 1 ||
      scroller.scrollHeight > scroller.clientHeight + 1;
    if (next !== this.scrollable) this.scrollable = next;
  }

  private syncScroller(): void {
    const scroller = this.scroller;
    if (!scroller) return;
    this.setLength(scroller, "--_max-height", this.maxHeight);
    this.setLength(scroller, "--_min-width", this.minWidth);
    const table = slottedTable(this.host);
    const caption = table ? captionOf(table) : undefined;
    const named = this.label !== undefined && this.label !== "";
    reflectLabelledBy(scroller, this.scrollable && !named && caption ? [caption] : null);
  }

  private setLength(element: HTMLElement, property: string, value: string | undefined): void {
    const safe = safeCssLength(value);
    if (safe === undefined) element.style.removeProperty(property);
    else element.style.setProperty(property, safe);
  }

  private refresh(): void {
    this.quietly(() => {
      const table = slottedTable(this.host);
      if (table) this.offerSorting(table);
      this.applySort();
    });
  }

  // A table with cells that span cannot have its rows moved, but with manual-sort the page does
  // the sorting and no rows are moved here, so the buttons stay.
  private isSortable(table: HTMLElement): boolean {
    return this.manualSort || !hasSpanningCells(table);
  }

  private offerSorting(table: HTMLElement): void {
    const sortable = this.isSortable(table);
    for (const header of sortableHeaders(table)) {
      if (sortable && !hasSortButton(header)) addSortButton(header);
      if (!sortable && hasSortButton(header)) this.withdrawSorting(header);
    }
  }

  // Taking the button away would drop focus to the page, so the header takes it.
  private withdrawSorting(header: HTMLElement): void {
    const button = Array.from(header.children).find((child) =>
      child.classList.contains("idg-table-sort"),
    );
    const focused = button !== undefined && isWithin(deepActiveElement(), button);
    removeSortButton(header);
    if (!focused) return;
    // A tabindex the page gave the header is its own and is left as it is.
    if (!header.hasAttribute("tabindex")) {
      header.setAttribute("tabindex", "-1");
      header.addEventListener(
        "blur",
        () => {
          header.removeAttribute("tabindex");
        },
        { once: true },
      );
    }
    this.focusAfterWrite.push(() => {
      header.focus({ preventScroll: true });
    });
  }

  private applySort(): void {
    const table = slottedTable(this.host);
    if (!table) return;
    const direction = oneOf(SORT_DIRECTIONS, this.sortDirection, "ascending");
    const headers = sortableHeaders(table);
    const active =
      this.sortKey === "" || !this.isSortable(table)
        ? undefined
        : headers.find((header) => sortKeyOf(header) === this.sortKey);
    for (const header of headers) {
      if (header === active) header.setAttribute("aria-sort", direction);
      else header.removeAttribute("aria-sort");
      const button = Array.from(header.children).find((child) =>
        child.classList.contains("idg-table-sort"),
      );
      if (this.busy) button?.setAttribute("aria-disabled", "true");
      else button?.removeAttribute("aria-disabled");
    }
    if (!this.manualSort) this.arrangeRows(table, active, direction);
  }

  private arrangeRows(
    table: HTMLElement,
    header: HTMLElement | undefined,
    direction: SortDirection,
  ): void {
    const column = header ? columnIndex(header) : -1;
    for (const group of bodyGroups(table)) {
      const rows = rowsOf(group);
      for (const row of rows) {
        if (!this.rowOrder.has(row)) this.rowOrder.set(row, this.rowCount++);
      }
      const order = header
        ? sortedRowOrder(
            rows.map((row) => sortValueOf(row, column)),
            direction,
          )
        : rows
            .map((_row, index) => index)
            .sort(
              (left, right) =>
                (this.rowOrder.get(rows[left] as Element) ?? 0) -
                (this.rowOrder.get(rows[right] as Element) ?? 0),
            );
      if (order.every((position, index) => position === index)) continue;
      this.moveRows(
        group,
        order.flatMap((position) => rows[position] ?? []),
      );
    }
  }

  // The row that holds focus is never taken out of the table, since that would drop focus, so
  // the rows are placed around it: those that sort before it before it, the rest after it.
  private moveRows(group: HTMLElement, rows: readonly HTMLElement[]): void {
    const active = deepActiveElement();
    const held = active ? rows.find((row) => isWithin(active, row)) : undefined;
    if (!held) {
      for (const row of rows) group.append(row);
      return;
    }
    const at = rows.indexOf(held);
    for (const row of rows.slice(0, at)) group.insertBefore(row, held);
    let anchor: Node = held;
    for (const row of rows.slice(at + 1)) {
      group.insertBefore(row, anchor.nextSibling);
      anchor = row;
    }
  }

  render() {
    const labelled = this.label !== undefined && this.label !== "";
    return [
      <div
        ref={(element) => (this.scroller = element)}
        class={{ scroller: true, focusable: this.scrollable }}
        part="scroller"
        role={this.scrollable ? "region" : undefined}
        tabindex={this.scrollable ? "0" : undefined}
        aria-label={this.scrollable && labelled ? this.label : undefined}
      >
        <slot
          onSlotchange={() => {
            this.refresh();
            this.watchSize();
          }}
        />
      </div>,
      // The region exists before a sort does, so changing its text is what is announced.
      <div class="visually-hidden" role="status">
        {this.status}
      </div>,
    ];
  }
}
