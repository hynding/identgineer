import { REGISTRY, type VariationState } from "@identgineer/variations";

/** An axis's value by the label the registry gives it, or the id where it has none (a theme added at run time). */
function labelled(axis: "theme" | "design" | "layout" | "ux", id: string): string {
  const variations: readonly { readonly id: string; readonly label: string }[] =
    REGISTRY[axis].variations;
  return variations.find((variation) => variation.id === id)?.label ?? id;
}

/** The look in words, for the inspector to say which combination its values are those of. */
export function describeLook(look: VariationState): string {
  const scheme = look.scheme === "system" ? "as the system sets it" : look.scheme;
  return [
    `theme ${labelled("theme", look.theme)}`,
    `design ${labelled("design", look.design)}`,
    `layout ${labelled("layout", look.layout)}`,
    `UX mode ${labelled("ux", look.ux)}`,
    `scheme ${scheme}`,
  ].join(", ");
}
