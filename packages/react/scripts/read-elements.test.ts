import { describe, expect, it } from "vitest";
import { readElements } from "./read-elements.ts";

const DECLARATIONS = `
declare global {
    interface HTMLIdgToastRegionElement extends Components.IdgToastRegion, HTMLStencilElement {}
    interface HTMLIdgAlertElement extends Components.IdgAlert, HTMLStencilElement {}
    interface HTMLElementTagNameMap {
        "idg-toast-region": HTMLIdgToastRegionElement;
        "idg-alert": HTMLIdgAlertElement;
    }
}
export namespace Components {
    interface IdgAlert {
        "dismissible": boolean;
        "variant"?: AlertVariant;
    }
    interface IdgToastRegion {
        "label"?: string;
    }
}
declare namespace LocalJSX {
    interface IdgAlert {
        "dismissible"?: boolean;
        /**
          * Fires when it closes.
         */
        "onIdgDismiss"?: (event: IdgAlertCustomEvent<void>) => void;
        "variant"?: AlertVariant;
    }
    interface IdgToastRegion {
        "label"?: string;
    }
}
`;

describe("readElements", () => {
  it("lists every element with its properties and events, by tag", () => {
    expect(readElements(DECLARATIONS)).toEqual([
      {
        tag: "idg-alert",
        name: "IdgAlert",
        properties: ["dismissible", "variant"],
        attributes: [],
        events: [{ handler: "onIdgDismiss", event: "idgDismiss" }],
      },
      {
        tag: "idg-toast-region",
        name: "IdgToastRegion",
        properties: ["label"],
        attributes: [],
        events: [],
      },
    ]);
  });

  it("takes a member that only the JSX interface has as an attribute, not a property", () => {
    const withForm = DECLARATIONS.replace(
      '"dismissible"?: boolean;\n        /**',
      '"dismissible"?: boolean;\n        "form"?: string;\n        /**',
    );
    expect(readElements(withForm)[0]).toMatchObject({
      properties: ["dismissible", "variant"],
      attributes: ["form"],
    });
  });

  it("names the element whose JSX interface is missing", () => {
    const broken = DECLARATIONS.replace("interface IdgToastRegion {", "interface Other {");
    expect(() => readElements(broken)).toThrow(/idg-toast-region.*IdgToastRegion/);
  });

  it("refuses a property that the wrapper reserves for React", () => {
    const reserved = DECLARATIONS.replaceAll('"label"?: string;', '"className"?: string;');
    expect(() => readElements(reserved)).toThrow(/idg-toast-region.*className/);
  });

  it("refuses a declaration file with no elements", () => {
    expect(() => readElements("declare namespace LocalJSX {}")).toThrow(/no elements/);
  });
});
