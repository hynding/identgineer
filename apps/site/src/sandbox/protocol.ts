import { parseVariations, type VariationState } from "@identgineer/variations";
import { SANDBOX_LIMITS, type Catalogue, type CatalogueEntry } from "./catalogue.ts";
import type { HeightReport } from "./frame-height.ts";
import { shownVariation } from "./preview-look.ts";
import { checkState, withoutLook, type SandboxState } from "./state.ts";

/**
 * The messages the sandbox page and its preview frame exchange through `postMessage`, the only
 * channel between them: the frame runs in an opaque origin and shares nothing else with the page.
 * Every message names the protocol and its version, and each side reads the other's messages as
 * untrusted data with the functions below, after checking that the message came from the window it
 * expects (`event.source`). A message that fails any check is ignored as a whole.
 *
 * The page sends two kinds: `render`, the variation to draw in and the state of the preview, a
 * description of an element (its tag, the values of its properties, its slots' content as a tree of
 * data, `slot-content.ts`) and never markup, and whether to draw it as a new element (`fresh`) or update the one drawn; and
 * `measure`, which asks for the frame's height again and changes nothing in it. Each is numbered
 * (`draw`), from one count. The frame sends `ready` once it listens, `rendered` once it
 * has drawn a state, `size` when the height its preview needs or its own height changes, with the
 * number of the last message it answers (`frame-height.ts`), `event` for each event of the element
 * and `refused` for a `render` it would not draw.
 *
 * A preview seen differently from the page (its own variation, its own width: `PreviewLook`) needs
 * no message of its own and no new field: the page sends the variation the preview is to be drawn
 * in, its own with the axes the preview sets (`renderMessage`), and gives its frame the width,
 * which the frame learns as the width of its window. The preview in a `render` is the component
 * alone.
 */
export const SANDBOX_PROTOCOL = "idg-sandbox";
/**
 * Version 2: a render's preview carries every slot's content as a tree (`slots`), where version 1
 * carried the default slot's text alone (`slot`). Each side refuses the other version whole.
 */
export const SANDBOX_PROTOCOL_VERSION = 2;

/** The tallest preview the frame reports, in CSS pixels: far past any page's sizing of it. */
export const MAX_REPORTED_HEIGHT = 100_000;

export interface RenderMessage {
  readonly type: "render";
  readonly variation: Partial<VariationState>;
  readonly preview: SandboxState;
  readonly draw: number;
  /** Whether to draw a new element, as the example starts, rather than update the one drawn. */
  readonly fresh: boolean;
}

/**
 * The render the page posts: the variation to draw in, which is the page's with each axis the
 * preview sets, and the component alone, without the look the page keeps beside it in its state.
 */
export function renderMessage(
  page: VariationState,
  state: SandboxState,
  draw: number,
  fresh: boolean,
) {
  return sandboxMessage({
    type: "render",
    variation: shownVariation(page, state.variation),
    preview: withoutLook(state),
    draw,
    fresh,
  } satisfies RenderMessage);
}

/** A request for the frame's height again, numbered as a render is, which changes nothing in it. */
export interface MeasureMessage {
  readonly type: "measure";
  readonly draw: number;
}

/** Why the frame did not draw a `render`: a fixed word, never text from the message. */
export type RefusalReason = "malformed" | "unknown-state";

export type FrameMessage =
  | { readonly type: "ready" }
  | { readonly type: "rendered"; readonly tag: string }
  | ({ readonly type: "size" } & HeightReport)
  | { readonly type: "event"; readonly tag: string; readonly name: string; readonly detail: string }
  | { readonly type: "refused"; readonly reason: RefusalReason };

type Envelope = Record<string, unknown> & { readonly type: unknown };

/** A height as the frame reports one: a finite number of CSS pixels within reason. */
function isHeight(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_REPORTED_HEIGHT
  );
}

/** A state's number: a whole number from 0, short of where counting loses its way. */
function isDraw(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** The message as a record of this protocol and version, or none. */
function envelope(data: unknown): Envelope | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const record = data as Record<string, unknown>;
  return record.protocol === SANDBOX_PROTOCOL && record.version === SANDBOX_PROTOCOL_VERSION
    ? (record as Envelope)
    : undefined;
}

/** A message of the protocol, ready to post: the envelope around its content. */
export function sandboxMessage<T extends { readonly type: string }>(content: T) {
  return { protocol: SANDBOX_PROTOCOL, version: SANDBOX_PROTOCOL_VERSION, ...content };
}

/**
 * What the frame makes of a message from the page: a `render` whose preview the catalogue allows,
 * with the variation's valid axes (an axis that is not one is left to its default), or a refusal
 * when it is a `render` it cannot draw; a `measure` with its number; or nothing for anything else.
 */
export function readPageMessage(
  data: unknown,
  catalogue: Catalogue,
):
  | RenderMessage
  | MeasureMessage
  | { readonly type: "refused"; readonly reason: RefusalReason }
  | undefined {
  const message = envelope(data);
  if (message?.type === "measure") {
    return isDraw(message.draw) ? { type: "measure", draw: message.draw } : undefined;
  }
  if (message?.type !== "render") return undefined;
  const { variation, preview, draw, fresh } = message;
  if (
    typeof variation !== "object" ||
    variation === null ||
    Array.isArray(variation) ||
    !isDraw(draw) ||
    typeof fresh !== "boolean"
  ) {
    return { type: "refused", reason: "malformed" };
  }
  const state = checkState(preview, catalogue);
  if (state === undefined) return { type: "refused", reason: "unknown-state" };
  // A look the page left in the preview is checked, with the rest, and not drawn: the frame is
  // given the variation to draw in, and its width is its window's.
  return {
    type: "render",
    variation: parseVariations(variation),
    preview: withoutLook(state),
    draw,
    fresh,
  };
}

const REFUSALS: readonly RefusalReason[] = ["malformed", "unknown-state"];

/**
 * What the page makes of a message from the frame, given the component it last asked the frame to
 * draw: `rendered` and `event` only for that component, an event only of the names it declares and
 * with its detail as text within its bound, heights only as finite numbers within reason and a
 * state's number only as a whole one.
 */
export function readFrameMessage(data: unknown, current: CatalogueEntry): FrameMessage | undefined {
  const message = envelope(data);
  switch (message?.type) {
    case "ready":
      return { type: "ready" };
    case "rendered":
      return message.tag === current.tag ? { type: "rendered", tag: current.tag } : undefined;
    case "size": {
      const { height, viewport, draw } = message;
      return isHeight(height) && isHeight(viewport) && isDraw(draw)
        ? { type: "size", height, viewport, draw }
        : undefined;
    }
    case "event": {
      const { tag, name, detail } = message;
      const event = current.events.find((candidate) => candidate.name === name);
      return tag === current.tag &&
        event !== undefined &&
        typeof detail === "string" &&
        detail.length <= SANDBOX_LIMITS.detail
        ? { type: "event", tag: current.tag, name: event.name, detail }
        : undefined;
    }
    case "refused": {
      const reason = REFUSALS.find((candidate) => candidate === message.reason);
      return reason === undefined ? undefined : { type: "refused", reason };
    }
    default:
      return undefined;
  }
}
