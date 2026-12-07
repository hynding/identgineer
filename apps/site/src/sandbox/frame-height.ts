/**
 * The height of the sandbox's preview frame. The page shows the frame at the height its preview
 * needs, within two bounds: at least `floor`, which a button's preview fits in every look, and at
 * most `cap`, four fifths of the window's height, so the whole frame fits in the window with the
 * site's bar above it, a phone on its side included; a preview taller than that scrolls inside the
 * frame. That height is a function of the last height the frame reported and the bounds alone, so
 * no ordering or timing of the frame's reports can hold it anywhere.
 *
 * A preview that takes its height from the frame's (a cover as tall as the screen, idg-layout)
 * reports a height that depends on the one it was given. So that it has the same height however it
 * was reached, the page measures every new state (but one of the slot's text alone), and sends the
 * state again as a new one when the bounds change, from one known height, the most: it gives the
 * frame the most, keeps showing the height it had, and takes the first report of that state made
 * at the most. The frame reports a state only once it has rendered it, so that report is of the
 * state; it may still be of a frame not yet given the most, which the page tells by the frame's
 * height. Such a preview is then the most, and stays so. Each later report is shown as it comes, so
 * text typed in, or a preview that changes by itself, moves the frame by as much as its content
 * and no more.
 */

/** What the frame reads, each time its preview's box or its own height changes. */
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

/** The least and the most height the page gives its frame, in CSS pixels. */
export interface FrameBounds {
  readonly floor: number;
  readonly cap: number;
}

export const FRAME_FLOOR = 128;
/** The part of the window's height the frame takes at most. */
const CAP_SHARE = 0.8;

/** The bounds in a window of a height, the most never below the least. */
export function frameBounds(windowHeight: number): FrameBounds {
  return { floor: FRAME_FLOOR, cap: Math.max(FRAME_FLOOR, Math.floor(windowHeight * CAP_SHARE)) };
}

/**
 * The page's sizing of its frame: the last height the frame reported that it took, within the
 * bounds it had then, so a measure after the bounds change shows no height they never allowed; the
 * number of the last state it sent; and whether it is measuring that state from the most.
 */
export interface FrameSizing {
  readonly content: number | undefined;
  readonly draw: number;
  readonly measuring: boolean;
}

export const FIRST_SIZING: FrameSizing = { content: undefined, draw: 0, measuring: false };

/**
 * What the frame reports of its height: as `HeightReading`, its device pixels to a CSS pixel (its
 * screen's and any zoom of the page's), and the state it drew last.
 */
export interface HeightReport {
  readonly height: number;
  readonly viewport: number;
  readonly scale: number;
  readonly draw: number;
}

/** A new state sent to the frame: measured from the most, unless only its slot's text changed. */
export function drawn(sizing: FrameSizing, measure: boolean): FrameSizing {
  return { ...sizing, draw: sizing.draw + 1, measuring: sizing.measuring || measure };
}

/**
 * A report from the frame, taken if it is of the last state and, while measuring, made at the most.
 */
export function reported(
  sizing: FrameSizing,
  report: HeightReport,
  bounds: FrameBounds,
): FrameSizing {
  if (report.draw !== sizing.draw || (sizing.measuring && !atTheMost(report, bounds))) {
    return sizing;
  }
  return { ...sizing, content: withinBounds(report.height, bounds), measuring: false };
}

/**
 * Whether the frame had the most height when it reported, to within the browser's rounding: it lays
 * a frame out in whole device pixels, rounding by less than one, and gives its height in whole CSS
 * pixels, rounding again by less than one, so on a zoomed page the frame given 720px can say 719px
 * or 721px, and a change of the frame's height by less than a device pixel changes nothing in it and
 * is never reported. Closer than those two roundings together, the frame is laid out at the most;
 * further from it, it has not been given the most yet.
 */
function atTheMost(report: HeightReport, bounds: FrameBounds): boolean {
  return Math.abs(report.viewport - bounds.cap) < 1 + 1 / report.scale;
}

function withinBounds(height: number, bounds: FrameBounds): number {
  return Math.min(bounds.cap, Math.max(bounds.floor, height));
}

/** The height the page shows: the content's within the bounds, the least before any. */
export function shownHeight(sizing: FrameSizing, bounds: FrameBounds): number {
  return sizing.content === undefined ? bounds.floor : withinBounds(sizing.content, bounds);
}

/** The height the frame is given: the one shown, or the most while measuring, shown cut to it. */
export function frameHeight(sizing: FrameSizing, bounds: FrameBounds): number {
  return sizing.measuring ? bounds.cap : shownHeight(sizing, bounds);
}
