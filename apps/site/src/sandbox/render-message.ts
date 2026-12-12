import type { VariationState } from "@identgineer/variations";
import { shownVariation } from "./preview-look.ts";
import { sandboxMessage, type RenderMessage } from "./protocol.ts";
import { withoutLook, type SandboxState } from "./state.ts";

// Its own module, which only the page imports: the frame reads this message and never makes it, and
// need not carry the registry's choices that `preview-look.ts` makes the bar from.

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
