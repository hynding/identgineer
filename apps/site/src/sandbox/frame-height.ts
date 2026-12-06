/**
 * What the frame measures, each time its preview's box or its own changes: the preview's height and
 * width, and the frame's, which the page sets (its height) and the window gives (its width).
 */
export interface HeightReading {
  readonly content: number;
  readonly contentWidth: number;
  readonly viewport: number;
  readonly viewportWidth: number;
}

/**
 * What the frame tells the page of its height: its content's, or that its content follows the
 * frame's own height (a cover as tall as the screen), which no height the page gives settles.
 */
export type HeightReport =
  { readonly type: "size"; readonly height: number } | { readonly type: "follows-height" };

/**
 * Turns the frame's readings into what it reports. The frame reads when its preview's box changes
 * and when its own does, so the last reading always has the height the page last gave it.
 *
 * Content is reported when drawn and whenever it changes. It follows the frame's height only when it
 * changed in answer to a height the page set after the last report, toward that report, with neither
 * its width nor the frame's changed: that is said once, the page then holds the frame at a height of
 * its own and the frame scrolls. The hold ends, and the content is reported again, when the content
 * changes by itself and no longer fills the frame, when a new state of the element does not fill it,
 * and when another element is drawn. A new state of the same element whose content still fills the
 * frame keeps it, so typing in a cover's text does not start the climb again at each key.
 */
export class FrameHeight {
  private tag = "";
  private last: HeightReading | undefined;
  private reported: number | undefined;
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
      return this.size(reading);
    }
    const contentChanged = reading.content !== last.content;
    const heightSet = reading.viewport !== last.viewport;
    if (this.follows) {
      return !heightSet && contentChanged && reading.content <= reading.viewport
        ? this.size(reading)
        : undefined;
    }
    if (!contentChanged) return undefined;
    if (heightSet && this.answers(last, reading)) {
      this.follows = true;
      return { type: "follows-height" };
    }
    return this.size(reading);
  }

  private size(reading: HeightReading): HeightReport {
    this.follows = false;
    this.reported = reading.content;
    return { type: "size", height: reading.content };
  }

  /** Whether the frame's new height is the page's answer to the last report, and nothing else moved. */
  private answers(last: HeightReading, reading: HeightReading): boolean {
    const reported = this.reported;
    return (
      reported !== undefined &&
      reading.viewportWidth === last.viewportWidth &&
      reading.contentWidth === last.contentWidth &&
      Math.abs(reading.viewport - reported) < Math.abs(last.viewport - reported)
    );
  }
}
