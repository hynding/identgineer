import { SAMPLE_PICTURES, type Catalogue, type CatalogueEntry } from "./catalogue.ts";

// A small catalogue for the sandbox's unit tests: a few components shaped like the library's, with
// slots of several kinds of content and components that go in them.

export const BUTTON: CatalogueEntry = {
  tag: "idg-button",
  summary: "A button.",
  group: "Controls",
  props: [
    {
      name: "variant",
      attribute: "variant",
      description: "",
      control: {
        kind: "choice",
        options: ["primary", "ghost"],
        optional: false,
        default: "primary",
      },
    },
    {
      name: "size",
      attribute: "size",
      description: "",
      control: { kind: "choice", options: [1, 2], optional: true },
    },
    { name: "href", attribute: "href", description: "", control: { kind: "text", url: "link" } },
    { name: "label", attribute: "label", description: "", control: { kind: "text" } },
    { name: "rows", attribute: "rows", description: "", control: { kind: "number" } },
    {
      name: "disabled",
      attribute: "disabled",
      description: "",
      control: { kind: "boolean", default: false },
    },
  ],
  uncontrolled: [{ name: "client", reason: "A script sets it." }],
  events: [],
  defaultSlot: true,
  slots: [
    { name: "", description: "The label.", content: "label" },
    { name: "start", description: "Before the label.", content: "icon" },
    { name: "end", description: "After the label.", content: "icon" },
  ],
  start: { props: { variant: "ghost" }, slots: { "": ["Save"] } },
};

export const ICON: CatalogueEntry = {
  tag: "idg-icon",
  summary: "An icon.",
  group: "Content",
  props: [
    {
      name: "name",
      attribute: "name",
      description: "",
      control: { kind: "choice", options: ["star", "check"], optional: true },
    },
    { name: "label", attribute: "label", description: "", control: { kind: "text" } },
  ],
  uncontrolled: [],
  events: [],
  defaultSlot: false,
  slots: [],
  start: { props: {}, slots: {} },
};

export const BADGE: CatalogueEntry = {
  ...ICON,
  tag: "idg-badge",
  props: [
    {
      name: "variant",
      attribute: "variant",
      description: "",
      control: { kind: "choice", options: ["neutral", "success"], optional: false },
    },
  ],
  defaultSlot: true,
  slots: [{ name: "", description: "The label.", content: "label" }],
};

export const LINK: CatalogueEntry = {
  ...ICON,
  tag: "idg-link",
  props: [
    { name: "href", attribute: "href", description: "", control: { kind: "text", url: "link" } },
  ],
  defaultSlot: true,
  slots: [{ name: "", description: "The text.", content: "label" }],
};

export const AVATAR: CatalogueEntry = {
  ...ICON,
  tag: "idg-avatar",
  props: [
    {
      name: "src",
      attribute: "src",
      description: "",
      control: { kind: "choice", options: [...SAMPLE_PICTURES], optional: true, pictures: true },
    },
  ],
};

export const CARD: CatalogueEntry = {
  ...ICON,
  tag: "idg-card",
  props: [{ name: "heading", attribute: "heading", description: "", control: { kind: "text" } }],
  events: [{ name: "idgPick", detail: "PickDetail" }],
  defaultSlot: true,
  slots: [
    { name: "", description: "The body.", content: "flow" },
    { name: "footer", description: "Actions.", content: "actions" },
    { name: "header", description: "Beside the heading.", content: "flow" },
    { name: "media", description: "A picture.", reason: "It loads no picture." },
  ],
};

export const ACCORDION: CatalogueEntry = {
  ...ICON,
  tag: "idg-accordion",
  props: [],
  defaultSlot: true,
  slots: [{ name: "", description: "Its items.", content: "accordion-items" }],
};

export const ACCORDION_ITEM: CatalogueEntry = {
  ...ICON,
  tag: "idg-accordion-item",
  props: [
    { name: "heading", attribute: "heading", description: "", control: { kind: "text" } },
    {
      name: "open",
      attribute: "open",
      description: "",
      control: { kind: "boolean", default: false },
    },
  ],
  defaultSlot: true,
  slots: [
    { name: "", description: "The panel.", content: "flow" },
    { name: "heading", description: "The button's content.", content: "label" },
  ],
};

export const CATALOGUE: Catalogue = {
  components: [BUTTON, ICON, BADGE, LINK, AVATAR, CARD, ACCORDION, ACCORDION_ITEM],
};
