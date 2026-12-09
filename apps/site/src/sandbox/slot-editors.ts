import type { SlotContentKind } from "./catalogue.ts";

/** A slot's editor: the kind of content it takes, or the reason the sandbox gives it none. */
export type SlotEditor = SlotContentKind | { readonly reason: string };

/** The editor of each slot of each component, by tag and then slot name (`""` the default). */
export type SlotEditors = Readonly<Record<string, Readonly<Record<string, SlotEditor>>>>;

// The reasons a slot has no editor, each said once.
const NATIVE_OPTIONS = {
  reason:
    "It takes native option and optgroup elements, which the sandbox does not draw: a page writes them in its markup.",
};
const NATIVE_TABLE = {
  reason:
    "It takes a native table with its caption, which the sandbox does not draw: a page writes it in its markup.",
};
const PAIRED_TABS = {
  reason:
    "Its idg-tab and idg-tab-panel elements go together, one tab for each panel in the same order, which a list of blocks for each slot would not keep in step.",
};
const FORM_CONTROL = {
  reason:
    "It takes one form control, such as idg-input, which the sandbox draws on its own: open that control to try it.",
};
const MEDIA = {
  reason:
    "It takes a picture or other media, which the sandbox does not draw here: it loads no picture a visitor names, and its sample pictures are for idg-avatar.",
};
const CHART = {
  reason: "It takes a small chart such as idg-sparkline, whose values a page sets from a script.",
};
const TOASTS = {
  reason:
    "It takes idg-toast elements, which a page adds as it shows each toast and the region takes away again: a toast that stays would not be one.",
};
const CONSENT_PANEL = {
  reason:
    "It takes an idg-consent-preferences, which works only with the consent store a page gives it, from a script.",
};
const SIGNED_IN = {
  reason:
    "The element shows it only for someone its client has signed in, and the sandbox gives it no client.",
};
const SIGNED_OUT = {
  reason:
    "The element shows it only once its client has said nobody is signed in, and the sandbox gives it no client.",
};

/**
 * Which slot takes what. A label takes text and inline elements; a body (`flow`) takes those,
 * paragraphs, lists and a few components; a slot meant for particular components takes those
 * alone. A slot given no editor says why. The catalogue's test fails for a slot of `docs.json` this
 * table does not name, and for a name here that is not a slot.
 */
export const SLOT_EDITORS: SlotEditors = {
  "idg-accordion": { "": "accordion-items" },
  "idg-accordion-item": { "": "flow", heading: "label" },
  "idg-alert": { "": "flow", title: "label" },
  "idg-avatar-group": { "": "avatars" },
  "idg-badge": { "": "label" },
  "idg-breadcrumb": { "": "breadcrumb-items" },
  "idg-breadcrumb-item": { "": "label" },
  "idg-button": { "": "label", start: "icon", end: "icon" },
  "idg-card": { "": "flow", header: "flow", footer: "flow", media: MEDIA },
  "idg-checkbox": { "": "label" },
  "idg-cluster": { "": "flow" },
  "idg-consent-banner": { message: "label", policy: "link", preferences: CONSENT_PANEL },
  "idg-cover": { "": "flow", top: "flow", bottom: "flow" },
  "idg-dialog": { "": "flow", header: "label", footer: "actions" },
  "idg-field": { "": FORM_CONTROL, label: "label", hint: "label", error: "label" },
  "idg-grid": { "": "flow" },
  "idg-input": { start: "icon", end: "icon" },
  "idg-layout": {
    "": "flow",
    brand: "link",
    navigation: "actions",
    actions: "actions",
    hero: "flow",
    aside: "flow",
    footer: "flow",
  },
  "idg-link": { "": "label" },
  "idg-menu": { "": "menu-items", trigger: "trigger" },
  "idg-menu-group": { "": "menu-items" },
  "idg-menu-item": { "": "label" },
  "idg-password-reset": { request: "link", "sign-in": "link" },
  "idg-popover": { "": "flow", trigger: "trigger" },
  "idg-radio": { "": "label" },
  "idg-radio-group": { "": "radios" },
  "idg-register": { "sign-in": "link" },
  "idg-select": { "": NATIVE_OPTIONS },
  "idg-session-guard": {
    "": SIGNED_IN,
    fallback: SIGNED_OUT,
    pending: "flow",
    "sign-out-outcome": SIGNED_OUT,
  },
  "idg-sidebar": { "": "flow", side: "flow" },
  "idg-sign-in": { reset: "link", register: "link" },
  "idg-stack": { "": "flow" },
  "idg-stat": { chart: CHART },
  "idg-switch": { "": "label" },
  "idg-switcher": { "": "flow" },
  "idg-tab": { "": "label" },
  "idg-tab-panel": { "": "flow" },
  "idg-table": { "": NATIVE_TABLE },
  "idg-tabs": { "": PAIRED_TABS, tab: PAIRED_TABS },
  "idg-toast-region": { "": TOASTS },
  "idg-tooltip": { "": "trigger" },
  "idg-user-menu": { items: SIGNED_IN, "signed-out": SIGNED_OUT },
};
