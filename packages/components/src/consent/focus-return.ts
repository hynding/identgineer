import { deepActiveElement, isWithin } from "../utils/focus";

/** Where focus went: back to what had it, to the main landmark, or nowhere (the body). */
export type FocusReturn = "previous" | "main" | "body";

// A browser always has an active element (the body at least), so none (null, or undefined in a mock) means a document that does
// not track focus, which cannot say the element refused it.
function takesFocus(element: Element, doc: Document): boolean {
  (element as HTMLElement).focus();
  const active = deepActiveElement(doc) as Element | null | undefined;
  return active === null || active === undefined || isWithin(active, element);
}

function isLive(candidate: unknown, doc: Document): candidate is HTMLElement {
  const element = candidate as Partial<HTMLElement> | null | undefined;
  return (
    typeof element === "object" &&
    element !== null &&
    typeof element.focus === "function" &&
    element.isConnected === true &&
    doc.contains(element as Node)
  );
}

const MAIN = "main, [role='main']";

/**
 * The page's main landmark: the document's own, else the first in a shadow tree, in the order the
 * page is written. A page shell such as idg-layout draws it inside its shadow tree, where a query of
 * the document does not reach.
 */
function mainLandmark(root: Document | ShadowRoot): HTMLElement | null {
  const own = root.querySelector<HTMLElement>(MAIN);
  if (own !== null) return own;
  for (const element of Array.from(root.querySelectorAll("*"))) {
    const inner = element.shadowRoot === null ? null : mainLandmark(element.shadowRoot);
    if (inner !== null) return inner;
  }
  return null;
}

/**
 * Puts focus somewhere sensible after something that had it went away: on `previous`, the element
 * that had focus before the user came to what is now gone, if it is still on the page; else on
 * the page's main landmark, in a shadow tree or not; else nothing, which leaves it on the body.
 *
 * A landmark is not focusable as it is, and the page owns it, so it is given `tabindex="-1"` only
 * while it has focus and gets back what it had when it loses it.
 */
export function returnFocus(previous: unknown, doc: Document): FocusReturn {
  try {
    if (isLive(previous, doc) && takesFocus(previous, doc)) return "previous";
    const main = mainLandmark(doc);
    if (main === null) return "body";
    if (!main.hasAttribute("tabindex")) {
      main.setAttribute("tabindex", "-1");
      main.addEventListener(
        "blur",
        () => {
          main.removeAttribute("tabindex");
        },
        { once: true },
      );
    }
    main.focus();
    return "main";
  } catch {
    return "body";
  }
}
