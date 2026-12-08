import type { CatalogueEntry, ControlledProp } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";

// Entries as the catalogue builds them for three components of the library, cut to the properties
// the snippet tests set: a button that may be a link, an input with many properties, and a dialog
// whose booleans are on by default.

function text(name: string, attribute = name): ControlledProp {
  return { name, attribute, description: "", control: { kind: "text" } };
}

function flag(name: string, attribute = name, fallback = false): ControlledProp {
  return { name, attribute, description: "", control: { kind: "boolean", default: fallback } };
}

function choice(name: string, options: readonly string[], fallback?: string): ControlledProp {
  return {
    name,
    attribute: name,
    description: "",
    control: {
      kind: "choice",
      options,
      optional: fallback === undefined,
      ...(fallback === undefined ? {} : { default: fallback }),
    },
  };
}

function entry(
  tag: string,
  props: readonly ControlledProp[],
  events: CatalogueEntry["events"],
  defaultSlot: boolean,
): CatalogueEntry {
  return {
    tag,
    summary: "",
    group: "",
    props,
    uncontrolled: [],
    events,
    defaultSlot,
    namedSlots: [],
    start: { props: {}, slot: "" },
  };
}

export const BUTTON = entry(
  "idg-button",
  [
    choice("variant", ["primary", "secondary", "danger"], "primary"),
    {
      name: "href",
      attribute: "href",
      description: "",
      control: { kind: "text", url: "link" },
    },
    flag("fullWidth", "full-width"),
    flag("disabled"),
  ],
  [],
  true,
);

export const INPUT = entry(
  "idg-input",
  [
    text("label"),
    choice("type", ["text", "email", "number"], "text"),
    text("value"),
    text("placeholder"),
    { name: "maxlength", attribute: "maxlength", description: "", control: { kind: "number" } },
    flag("required"),
    flag("readonly"),
    flag("disabled"),
  ],
  [
    { name: "idgInput", detail: "ValueDetail" },
    { name: "idgChange", detail: "ValueDetail" },
  ],
  false,
);

export const DIALOG = entry(
  "idg-dialog",
  [flag("open"), flag("modal", "modal", true), flag("dismissible", "dismissible", true)],
  [
    { name: "idgClose", detail: "DialogCloseDetail" },
    { name: "idgCancel", detail: "void" },
  ],
  true,
);

export const CARD = entry("idg-card", [text("heading"), text("label")], [], true);

export function stateOf(tag: string, props: SandboxState["props"] = {}, slot = ""): SandboxState {
  return { tag, props, slot };
}
