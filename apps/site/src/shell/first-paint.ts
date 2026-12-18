/**
 * The id of an empty element the shell draws right after the last of its header's items, which every
 * page's head names as the element its first paint waits for (`scripts/document.ts`). The shell's
 * own tree comes before what is slotted into it, and the header's items (the brand, the navigation
 * and the two actions, each a button whose icon follows its shadow tree) would each move the
 * header, and the page under it, as they arrived. Past this element the page paints as it arrives.
 */
export const HEADER_END_ID = "header-end";
