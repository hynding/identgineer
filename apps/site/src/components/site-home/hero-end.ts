/**
 * The id of an empty element the home page draws right after its hero's actions, which its head
 * names as a second element its first paint waits for (`scripts/document.ts`). Each action is a
 * button whose icon comes before its label: one painted with its icon and not yet its label is
 * narrow, and widens, and may move to the next row, as the label arrives (issue 149). The hero is
 * the first of the page's content, so its paint waits for little more than its own text. A module
 * of its own, so that only the home page's code carries it.
 */
export const HERO_END_ID = "hero-end";
