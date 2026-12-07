/**
 * What the frame measures, each time its preview's box or its own changes: the height the preview
 * needs, its box's and a sideways scrollbar's below it, and the frame's, which the page sets.
 */
export interface HeightReading {
  readonly content: number;
  readonly viewport: number;
}

/**
 * The reading of the frame's measures: its preview's box, the frame's height, which the page sets,
 * and the part of it not under a sideways scrollbar. A preview wider than the frame (a word longer
 * than a line) gives the frame that scrollbar below it, which the frame's height must hold too, or
 * the preview would scroll down as well and the scrollbar that brings narrow it into more lines.
 */
export function heightReading(measures: {
  readonly box: number;
  readonly frame: number;
  readonly visible: number;
}): HeightReading {
  return {
    content: Math.ceil(measures.box) + measures.frame - measures.visible,
    viewport: measures.frame,
  };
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
 * Content is reported at the first reading and whenever it changes. It follows the frame's height
 * when the frame's height changed (to the height reported) and the content is still taller than the
 * frame, in a reading that is not of a new text alone (typed so fast that the frame took the height
 * of one key's text before it measured the next, which is text grown, not content following): content that takes the height it is given is then as tall as the frame, and a scrollbar
 * that went with the frame's growth only makes it wider, so shorter. That is said once; the page
 * then holds the frame on a stage of its own and the frame scrolls. While held, a change of the
 * frame's height (the stage, the window) is the content following it and is not reported, nor is a
 * change of the slot's text alone (a cover's text typed in, which may be taller than the stage), so
 * neither starts the climb again. Any other change, by itself or in a state drawn anew (another
 * component, another property), is reported, and the frame hugs the content again. So is any
 * reading of a held frame whose content no longer fills it, whatever changed, so a hold always ends
 * once it leaves the frame empty below the content: a frame shrinking to its content never starts a
 * climb.
 */
export class FrameHeight {
  private last: HeightReading | undefined;
  private held = false;
  private textOnly = false;

  /** Says the frame drew a new state, and whether only the slot's text changed. */
  drew(textOnly: boolean): void {
    this.textOnly = textOnly;
  }

  read(reading: HeightReading): HeightReport | undefined {
    const last = this.last;
    const textOnly = this.textOnly;
    this.last = reading;
    this.textOnly = false;
    if (last === undefined) return this.size(reading);
    if (this.held && reading.content < reading.viewport) return this.size(reading);
    if (reading.content === last.content) return undefined;
    const resized = reading.viewport !== last.viewport;
    if (this.held) return resized || textOnly ? undefined : this.size(reading);
    if (resized && !textOnly && reading.content > reading.viewport) {
      this.held = true;
      return { type: "follows-height" };
    }
    return this.size(reading);
  }

  private size(reading: HeightReading): HeightReport {
    this.held = false;
    return { type: "size", height: reading.content };
  }
}
