/**
 * The id of an empty element the shell draws right after the last of its header's items, which every
 * page's head names as the element its first paint waits for (`scripts/document.ts`). The shell's
 * own tree comes before what is slotted into it, and the header's items (the brand, the navigation
 * and the two actions, each a button whose icon follows its shadow tree) would each move the
 * header, and the page under it, as they arrived. Past this element the page paints as it arrives.
 */
export const HEADER_END_ID = "header-end";

/**
 * The id of an empty element the home page draws right after its hero's actions, which its head
 * names as a second element its first paint waits for. Each action is a button whose icon comes
 * before its label: one painted with its icon and not yet its label is narrow, and widens, and may
 * move to the next row, as the label arrives (issue 149). The hero is the first of the page's
 * content, so its paint waits for little more than its own text.
 */
export const HERO_END_ID = "hero-end";

/** The ids of the elements a page's first paint waits for, by the page's component. */
export function firstPaintWaitsFor(component: string): readonly string[] {
  return component === "site-home" ? [HEADER_END_ID, HERO_END_ID] : [HEADER_END_ID];
}
