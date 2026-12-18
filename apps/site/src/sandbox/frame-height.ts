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
 * was reached, the page measures every new state (but one of the slot's text alone), and asks the
 * frame for its height again when the most changes, from one known height, the most: it gives the
 * frame the most, keeps showing the height it had, and takes the first report of that state or
 * request made with the frame laid out nearer the most than the height it had before. The frame
 * reports only once it has rendered, so that report is of the state; the browser lays a frame out
 * in whole device pixels and gives its height in whole CSS pixels, so on a zoomed page or a dense
 * screen the frame given the most can be a few pixels off it, and a change of less than a device
 * pixel is never reported, which is why the page asks which height is nearer rather than for the
 * most itself. When the most is within `NEAR` of the height before, no report can tell the two
 * apart and the first one ends the measure. Such a preview is then the most, and stays so. Each
 * later report is shown as it comes, so text typed in, or a preview that changes by itself, moves
 * the frame by as much as its content and no more.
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
 * number of the last message it sent; whether it is measuring from the most; the height the
 * frame had before the measure gave it the most; and, where the measure began again while it was
 * pending (the window's height changed with the frame out of view), the most it was given first.
 */
export interface FrameSizing {
  readonly content: number | undefined;
  readonly draw: number;
  readonly measuring: boolean;
  readonly from: number;
  readonly given?: number;
}

export const FIRST_SIZING: FrameSizing = {
  content: undefined,
  draw: 0,
  measuring: false,
  from: FRAME_FLOOR,
};

/** What the frame reports of its height: as `HeightReading`, and the message it answers last. */
export interface HeightReport {
  readonly height: number;
  readonly viewport: number;
  readonly draw: number;
}

/**
 * The most's distance from the height before within which no report tells the two apart: far past
 * the browser's roundings of a frame's height, a few pixels at the most.
 */
export const NEAR = 16;

/**
 * A new message to the frame, in the bounds the frame has until it is sent: a state, measured from
 * the most unless only its slot's text changed, or a request for its height again, always measured.
 * A measure begun keeps the height the frame had before it, which the frame may not have left yet.
 */
export function drawn(sizing: FrameSizing, measure: boolean, bounds: FrameBounds): FrameSizing {
  const draw = sizing.draw + 1;
  if (!sizing.measuring) {
    return {
      ...settledSizing(sizing),
      draw,
      measuring: measure,
      from: frameHeight(sizing, bounds),
    };
  }
  // The frame may still be laid out at the most it was given, which is no measure of a new one.
  return measure ? { ...sizing, draw, given: bounds.cap } : { ...sizing, draw };
}

/** The sizing without the most of a measure begun again, which ends with the measure. */
function settledSizing(sizing: FrameSizing): FrameSizing {
  const { content, draw, measuring, from } = sizing;
  return { content, draw, measuring, from };
}

/**
 * A report from the frame, taken if it answers the last message and, while measuring, was made with
 * the frame at the most rather than at the height before.
 */
export function reported(
  sizing: FrameSizing,
  report: HeightReport,
  bounds: FrameBounds,
): FrameSizing {
  if (report.draw !== sizing.draw || (sizing.measuring && !nearerTheMost(report, sizing, bounds))) {
    return sizing;
  }
  return {
    ...settledSizing(sizing),
    content: withinBounds(report.height, bounds),
    measuring: false,
  };
}

/** Whether the report was made nearer the most than every height the frame had before it. */
function nearerTheMost(report: HeightReport, sizing: FrameSizing, bounds: FrameBounds): boolean {
  return [sizing.from, sizing.given].every(
    (before) =>
      before === undefined ||
      Math.abs(bounds.cap - before) <= NEAR ||
      Math.abs(report.viewport - bounds.cap) < Math.abs(report.viewport - before),
  );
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
