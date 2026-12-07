/**
 * What the frame measures, each time its preview's box or its own changes: the preview's height and
 * the frame's, which the page sets.
 */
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
 * Turns the frame's readings into what it reports. The frame reads when its preview's box changes
 * and when its own does, so the last reading always has the height the frame was given last.
 *
 * Content is reported at the first reading and whenever it changes. It follows the frame's height when the
 * frame's height changed and the content changed by exactly as much, so it stays the same amount
 * taller than the frame (its padding): a content that wraps differently at another width changes by
 * some other amount. That is said once; the page then holds the frame on a stage of its own and the
 * frame scrolls. The content stays held while it keeps that same excess over the frame, whatever the
 * frame's height (the stage follows the window), and in a new state drawn with it (a cover's text
 * typed in), so typing does not start the climb again at each key. Any other content, in a state
 * drawn anew or changed by itself, is reported, and the frame hugs it again.
 */
export class FrameHeight {
  private last: HeightReading | undefined;
  /** How much taller than the frame content that follows its height is, while it is held. */
  private excess: number | undefined;

  read(reading: HeightReading): HeightReport | undefined {
    const last = this.last;
    this.last = reading;
    const excess = reading.content - reading.viewport;
    if (this.excess !== undefined) return excess === this.excess ? undefined : this.size(reading);
    if (last === undefined) return this.size(reading);
    if (reading.content === last.content) return undefined;
    if (excess === last.content - last.viewport) {
      this.excess = excess;
      return { type: "follows-height" };
    }
    return this.size(reading);
  }

  private size(reading: HeightReading): HeightReport {
    this.excess = undefined;
    return { type: "size", height: reading.content };
  }
}
