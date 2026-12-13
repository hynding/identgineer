/**
 * The limits the page draws on the server, kept apart from the store and the sanitiser they come
 * from so that the page does not load them (and the generator behind them) before they are needed.
 * `initial-state.test.ts` holds the logo limit equal to the sanitiser's.
 */

/** The most kits the demo holds: a visitor who has reached it starts again to make room. */
export const MAX_KITS = 5;

/** The example kit's document id: what a session starts with, and what "Start again" restores. */
export const EXAMPLE_DOCUMENT_ID = "example";

/** The most a logo or a mark may weigh, in KiB: the limit of the sanitiser. */
export const LOGO_LIMIT_KIB = 512;
