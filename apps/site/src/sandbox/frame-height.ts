/** What the frame measures: its preview's height and its own, the page's sizing of it. */
export interface HeightReading {
  readonly content: number;
  readonly viewport: number;
}

/**
 * What the frame tells the page of its height: its content's, or that its content follows the
 * frame's own height (a cover as tall as the screen), which no height the page gives settles.
 */
export type HeightReport =
  { readonly type: "size"; readonly height: number } | { readonly type: "follows-height" };

/**
 * Turns the frame's readings into what it reports. Content is reported when drawn and when it
 * changes on its own. Content that changes when only the page has changed the frame's height
 * follows it: that is said once, the page then holds the frame at a fixed height and the frame
 * scrolls, and nothing more is reported for the element while its content stays taller than the
 * frame, so no state of it starts the climb again.
 */
export class FrameHeight {
  private tag = "";
  private last: HeightReading | undefined;
  private follows = false;

  /** A state of the tag was drawn: the next reading is reported. */
  drawn(tag: string): void {
    if (tag !== this.tag) this.follows = false;
    this.tag = tag;
    this.last = undefined;
  }

  read(reading: HeightReading): HeightReport | undefined {
    const last = this.last;
    this.last = reading;
    if (last === undefined) {
      if (this.follows && reading.content > reading.viewport) return { type: "follows-height" };
      this.follows = false;
      return { type: "size", height: reading.content };
    }
    if (this.follows || reading.content === last.content) return undefined;
    if (reading.viewport !== last.viewport) {
      this.follows = true;
      return { type: "follows-height" };
    }
    return { type: "size", height: reading.content };
  }
}
