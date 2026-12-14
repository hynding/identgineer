import { FIRST_SIZING, reported, type FrameBounds, type FrameSizing } from "./frame-height.ts";
import type { FrameMessage } from "./protocol.ts";
import type { FrameSide } from "./state.ts";

/*
 * The compare view draws the preview in two frames, each the same isolated document in an opaque
 * origin. The page tells them apart by the window a message comes from and by nothing a message
 * says, so neither frame can speak for the other, and a window that is neither is not heard at all.
 */

/** What the page shows of one frame: its height, whether it has drawn, refused or said nothing. */
export interface FrameView {
  readonly sizing: FrameSizing;
  /** Whether the frame has drawn what the page sent it, so it is shown. */
  readonly shown: boolean;
  /** Whether the frame said it would not draw the last state it was sent. */
  readonly refused: boolean;
  /** Whether the frame has said nothing for longer than it should since it was given its address. */
  readonly silent: boolean;
}

/** A frame not yet heard from: hidden behind the note, at the least height. */
export const FIRST_VIEW: FrameView = {
  sizing: FIRST_SIZING,
  shown: false,
  refused: false,
  silent: false,
};

/** The windows of the frames there are now: the second frame's only while it is drawn. */
export type FrameWindows = Partial<Readonly<Record<FrameSide, Window | null | undefined>>>;

/**
 * The frame a message is from: the one whose window sent it, in the opaque origin every frame has,
 * or none, for any other window and for a message no window sent.
 */
export function sideOf(
  source: MessageEventSource | null,
  origin: string,
  windows: FrameWindows,
): FrameSide | undefined {
  if (source === null || origin !== "null") return undefined;
  if (source === windows.first) return "first";
  if (source === windows.second) return "second";
  return undefined;
}

/** A frame's view after a message heard from that frame. */
export function viewAfter(view: FrameView, message: FrameMessage, bounds: FrameBounds): FrameView {
  const heard = { ...view, silent: false };
  switch (message.type) {
    case "rendered":
      return { ...heard, shown: true, refused: false };
    case "refused":
      return { ...heard, refused: true };
    case "size":
      return { ...heard, sizing: reported(view.sizing, message, bounds) };
    default:
      return heard;
  }
}
