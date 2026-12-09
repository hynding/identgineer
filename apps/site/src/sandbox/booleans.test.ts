import { describe, expect, it } from "vitest";
import { fitsControl, type CatalogueEntry, type Control } from "./catalogue.ts";
import { checkState, decodeState, encodeState } from "./state.ts";
import { BUTTON, CATALOGUE } from "./test-catalogue.ts";

// A boolean with no default (a property a component leaves unset until an overlay sets it) has two
// states, not three: it is set, or it is unset. There is no false to be set, since the component
// reads the property unset and the property false differently (`aria-expanded` is absent, or
// "false"), and no checkbox can say which was meant. A boolean with a default has both values.

const NO_DEFAULT: Control = { kind: "boolean" };
const DEFAULT_OFF: Control = { kind: "boolean", default: false };
const DEFAULT_ON: Control = { kind: "boolean", default: true };

const WITH_NO_DEFAULT: CatalogueEntry = {
  ...BUTTON,
  props: [
    ...BUTTON.props,
    {
      name: "accessibleExpanded",
      attribute: "accessible-expanded",
      description: "",
      control: NO_DEFAULT,
    },
  ],
};
const CATALOGUE_WITH = { components: [WITH_NO_DEFAULT, ...CATALOGUE.components.slice(1)] };

describe("a boolean property with no default", () => {
  it("is true or unset, and never false", () => {
    expect(fitsControl(NO_DEFAULT, true)).toBe(true);
    expect(fitsControl(NO_DEFAULT, false)).toBe(false);
  });

  it("is true or false where it has a default", () => {
    for (const control of [DEFAULT_OFF, DEFAULT_ON]) {
      expect(fitsControl(control, true)).toBe(true);
      expect(fitsControl(control, false)).toBe(true);
    }
  });

  it("is a state's property only as true", () => {
    const state = (value: boolean) => ({
      tag: "idg-button",
      props: { accessibleExpanded: value },
      slots: {},
    });
    expect(checkState(state(true), CATALOGUE_WITH)).toBeDefined();
    expect(checkState(state(false), CATALOGUE_WITH)).toBeUndefined();
  });

  it("is unset where an address says false, and the address says so as it is dropped", () => {
    const read = decodeState(
      "v=1&component=idg-button&prop.accessibleExpanded=false&prop.disabled=false",
      CATALOGUE_WITH,
      WITH_NO_DEFAULT,
    );
    expect(read.state.props).toEqual({ disabled: false });
    expect(read.dropped).toBe(1);
    expect(encodeState(read.state)).not.toContain("accessibleExpanded");
  });
});
