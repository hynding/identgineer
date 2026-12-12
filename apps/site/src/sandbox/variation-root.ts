import { REGISTRY, type VariationState } from "@identgineer/variations";

/*
 * The sandbox's pages show and follow a variation on a document's root themselves, with only the
 * registry of `@identgineer/variations`, which every page loads, rather than with its
 * `applyVariations` and `onVariationsChange`. Each other part of the package that the sandbox took
 * alone would be split by the bundler into a chunk of its own on every page that loads it, and each
 * chunk is a request with the site's headers (about 4 KB). Nothing is lost: the variation the page
 * sends is validated (`readPageMessage`), and a component that follows the variation inside the
 * frame (the variation switcher) notices a change of these attributes as it does any other.
 */

/** The axes and the scheme, in the registry's order. */
export const VARIATION_KEYS = ["theme", "design", "layout", "ux", "scheme"] as const;

/** The attributes the variation is written in on a document's root. */
const ATTRIBUTES = VARIATION_KEYS.map((key) => REGISTRY[key].attribute);

/** Writes the variation on the root as the package does: each axis's attribute, a system scheme as none. */
export function showVariation(root: Element, state: VariationState): void {
  for (const key of VARIATION_KEYS) {
    const { attribute } = REGISTRY[key];
    if (key === "scheme" && state.scheme === "system") root.removeAttribute(attribute);
    else root.setAttribute(attribute, state[key]);
  }
}

/** Calls the listener after each change of the variation's attributes on the root; returns the stop. */
export function followVariation(root: Element, listener: () => void): () => void {
  const view = root.ownerDocument.defaultView;
  if (!view) return () => undefined;
  const observer = new view.MutationObserver(listener);
  observer.observe(root, { attributes: true, attributeFilter: ATTRIBUTES });
  return () => {
    observer.disconnect();
  };
}
