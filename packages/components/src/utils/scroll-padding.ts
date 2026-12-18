// The size of the bar a layout pins is the token's, which is a bar of one row. A bar that wraps is
// taller, and the layout publishes what it measures in the custom property that is read first.
const PINNED_INSET = "--idg-layout-pinned-inset";
const INSET = `var(${PINNED_INSET}, var(--idg-layout-sticky-inset))`;

// An embedded shell's chrome sits inside the page and under the page's bar like any content, so it
// takes no margin that would cancel the padding.
const CHROME =
  'idg-layout:not([embedded]) > :is([slot="brand"], [slot="navigation"], [slot="actions"])';

const TEXT_ENTRY =
  "input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset]), textarea, [contenteditable]:not([contenteditable=false])";
const TEXT_COMPONENTS = "idg-input, idg-textarea";
const TEXT_FOCUSED = [
  `${CHROME}:is(${TEXT_ENTRY}):focus`,
  `${CHROME} :is(${TEXT_ENTRY}):focus`,
  `${CHROME}:is(${TEXT_COMPONENTS}):focus-within`,
  `${CHROME} :is(${TEXT_COMPONENTS}):focus-within`,
].join(", ");

// Chrome applies the padding to a focused element inside the pinned bar itself and, finding it "too
// near the top", scrolls the page to the top. So the bar's own regions cancel the padding for what
// they hold, through a property that inherits into the shadow roots of idg- controls, which read it
// in their own sheets. A script that scrolls a target into view while the bar has focus still lands
// it under the bar, because the padding stays on for everything else. Chrome's reveal of an editable
// element ignores scroll-margin and takes the root padding, so that padding is dropped, and only,
// while text entry in the bar has focus.
export const SCROLL_PADDING_RULES = [
  `:root { scroll-padding-block-start: ${INSET}; }`,
  `${CHROME} { --_idg-chrome-scroll-margin: calc(-1 * ${INSET}); }`,
  `${CHROME}, ${CHROME} * { scroll-margin-block-start: var(--_idg-chrome-scroll-margin, 0px); }`,
  `:root:has(${TEXT_FOCUSED}) { scroll-padding-block-start: 0; }`,
].join("\n");

let holders = 0;
let sheet: CSSStyleSheet | undefined;
const pinned = new Map<object, number>();
let pinnedSheet: CSSStyleSheet | undefined;

/**
 * Keeps a focused element clear of chrome pinned to the top of the viewport. The browser scrolls a
 * focused element into view without knowing a sticky bar covers the first rows of the page, so the
 * page's own scroller is padded by the layout's `--idg-layout-sticky-inset`, which is `0px` for a
 * layout that pins nothing, and the height of the bar while one that wraps is pinned. The rule is adopted as a constructable stylesheet, which `style-src`
 * does not govern, and calls are counted so the sheet stays while any shell is on the page.
 */
export function reserveScrollPadding(document: Document): void {
  holders += 1;
  if (holders > 1 || typeof CSSStyleSheet === "undefined") return;
  sheet = new CSSStyleSheet();
  sheet.replaceSync(SCROLL_PADDING_RULES);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

export function releaseScrollPadding(document: Document): void {
  holders = Math.max(0, holders - 1);
  if (holders > 0 || sheet === undefined) return;
  const added = sheet;
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== added);
  sheet = undefined;
}

/**
 * Publishes how tall the bar a shell pins is, `0` while it pins none, or `undefined` once it is gone
 * or embedded, so that what the page keeps clear of the bar is the bar as it is drawn now. With
 * several shells it is the tallest.
 * It is set as the text of an adopted stylesheet, as the rules above are, so a strict `style-src`
 * and the prerendered markup are as they were, and the token's size holds until a bar is measured.
 */
export function pinInset(document: Document, owner: object, size: number | undefined): void {
  if (typeof CSSStyleSheet === "undefined") return;
  if (size === undefined) pinned.delete(owner);
  else pinned.set(owner, size);
  if (pinned.size === 0) {
    if (pinnedSheet === undefined) return;
    const dropped = pinnedSheet;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== dropped);
    pinnedSheet = undefined;
    return;
  }
  const tallest = Number(Math.max(...pinned.values()).toFixed(2));
  const first = pinnedSheet === undefined;
  const opened = first ? targetWhereTheAddressPutIt(document, tallest) : undefined;
  if (pinnedSheet === undefined) {
    pinnedSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, pinnedSheet];
  }
  pinnedSheet.replaceSync(`:root { ${PINNED_INSET}: ${String(tallest)}px; }`);
  opened?.scrollIntoView({ block: "start", behavior: "instant" });
}

const SAME_PLACE = 1.5;

/**
 * The element the address names, when the page is still where opening the address left it and the
 * measured bar covers it. The browser put it at the top of the window before any bar was measured,
 * by its own margin alone or under the padding the token gave, and a bar that wraps on its own is
 * taller than either, so once the bar is measured the element is under it and nothing moves it. A
 * bar of one row is measured within a pixel or so of the token and leaves the element in view, so
 * the page is not moved by that pixel as it hydrates. Whoever has scrolled since has the element
 * somewhere else, and is left where they are.
 */
function targetWhereTheAddressPutIt(document: Document, bar: number): Element | undefined {
  if (document.location.hash === "") return undefined;
  const target = document.querySelector(":target");
  if (!target) return undefined;
  const margin = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
  const padding =
    Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const top = target.getBoundingClientRect().top;
  const there = [margin, padding + margin].some((place) => Math.abs(top - place) < SAME_PLACE);
  return there && top < bar - SAME_PLACE ? target : undefined;
}

/**
 * Brings the element the address names into view when the shell that holds it first renders, and
 * the page has not moved from the top since it opened. A page that is not prerendered lays a
 * shell's content out only once the shell has rendered, after the browser has given up placing the
 * element, so the page is left at the top with the element far below. A prerendered page was
 * placed by the browser and is not at the top, unless the element was already in view there, where
 * this moves nothing. A page reloaded or returned to keeps the place the browser gave back.
 */
export function revealAddressTarget(document: Document, host: Element): void {
  const view = document.defaultView;
  if (document.location.hash === "" || view?.scrollY !== 0) return;
  const [entry] = view.performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  if (entry !== undefined && entry.type !== "navigate") return;
  const target = document.querySelector(":target");
  if (target && host.contains(target))
    target.scrollIntoView({ block: "start", behavior: "instant" });
}
