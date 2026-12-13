import { REGISTRY } from "@identgineer/variations";

/*
 * The preview region wears its own look, set as attributes of its own element (as a tile of the
 * variations gallery does). What the controls change is this value and nothing else: the page's
 * variation, which the visitor chose and the browser stored, is neither read nor written here.
 */

export interface RegionLook {
  readonly design: string;
  readonly layout: string;
  readonly ux: string;
  readonly scheme: RegionScheme;
}

/** The region offers the two schemes themselves, not the registry's "system", which would follow the page. */
export const REGION_SCHEMES = ["light", "dark"] as const;
export type RegionScheme = (typeof REGION_SCHEMES)[number];

export type RegionKey = keyof RegionLook;

/** What a new session shows, and what the server draws. */
export const DEFAULT_REGION_LOOK: RegionLook = {
  design: REGISTRY.design.defaultId,
  layout: REGISTRY.layout.defaultId,
  ux: REGISTRY.ux.defaultId,
  scheme: "light",
};

export interface RegionControl {
  readonly key: RegionKey;
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

const SCHEME_LABELS: Readonly<Record<RegionScheme, string>> = { light: "Light", dark: "Dark" };

/** The controls, from the registry, so that a value added to it is offered. */
export const REGION_CONTROLS: readonly RegionControl[] = [
  {
    key: "design",
    label: "Design of the preview",
    options: REGISTRY.design.variations.map(({ id, label }) => ({ value: id, label })),
  },
  {
    key: "layout",
    label: "Layout of the preview",
    options: REGISTRY.layout.variations.map(({ id, label }) => ({ value: id, label })),
  },
  {
    key: "ux",
    label: "UX mode of the preview",
    options: REGISTRY.ux.variations.map(({ id, label }) => ({ value: id, label })),
  },
  {
    key: "scheme",
    label: "Colour scheme of the preview",
    options: REGION_SCHEMES.map((value) => ({ value, label: SCHEME_LABELS[value] })),
  },
];

/** The attributes the region carries for a look: the registry's names for them. */
export function lookAttributes(look: RegionLook): Record<string, string> {
  return {
    [REGISTRY.design.attribute]: look.design,
    [REGISTRY.layout.attribute]: look.layout,
    [REGISTRY.ux.attribute]: look.ux,
    [REGISTRY.scheme.attribute]: look.scheme,
  };
}

/**
 * The look with one choice changed, or nothing when the value is not one the control offers: a
 * choice arrives from the page's own controls, but it is checked against the registry all the same.
 */
export function withChoice(
  look: RegionLook,
  key: RegionKey,
  value: unknown,
): RegionLook | undefined {
  const control = REGION_CONTROLS.find((candidate) => candidate.key === key);
  if (control?.options.some((option) => option.value === value) !== true) return undefined;
  return { ...look, [key]: value };
}
