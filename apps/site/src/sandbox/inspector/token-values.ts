import type { VariationState } from "@identgineer/variations";
import { showVariation } from "../variation-root.ts";

/** What a reader gives back for an element: the computed value of a custom property by its name. */
export type StyleReader = (element: Element) => Pick<CSSStyleDeclaration, "getPropertyValue">;

function windowStyle(element: Element): ReturnType<StyleReader> {
  const view = element.ownerDocument.defaultView;
  if (view === null) throw new Error("The probe is not in a document that has a window");
  return view.getComputedStyle(element);
}

/**
 * The value each token has in a look, read as the browser resolves it: a hidden element, put in the
 * page, carries the look's five attributes as a document's root would, and each custom property is
 * read from its computed style. The tokens' stylesheets select by those attributes, on any element,
 * and every rule that sets a token from another (a shadow from the theme's colours) is on the same
 * element as the theme, so the values are those the look gives and not the page's. The element is
 * taken out again before this returns, so a look is read without a trace; it takes the look as an
 * argument, so another look can be read the same way.
 */
export function readTokenValues(
  host: Element,
  look: VariationState,
  names: readonly string[],
  reader: StyleReader = windowStyle,
): ReadonlyMap<string, string> {
  const probe = host.ownerDocument.createElement("div");
  probe.setAttribute("hidden", "");
  probe.setAttribute("aria-hidden", "true");
  showVariation(probe, look);
  host.append(probe);
  try {
    const style = reader(probe);
    return new Map(names.map((name) => [name, style.getPropertyValue(name).trim()]));
  } finally {
    probe.remove();
  }
}
