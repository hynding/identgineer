import { describe, expect, it } from "vitest";
import { separateElementInterfaces } from "./separate-element-interfaces.ts";

const PER_ELEMENT = "interface IdgInput extends Components.IdgInput, HTMLElement {}";

const SOURCE = [
  "    interface HTMLIdgInputElement extends Components.IdgInput, HTMLStencilElement {",
  "    }",
  "    interface HTMLIdgButtonElement extends Components.IdgButton, HTMLStencilElement {",
  "    }",
].join("\n");

describe("separateElementInterfaces", () => {
  it("leaves the named properties of HTMLElement out of the element interface that declares them itself", () => {
    expect(
      separateElementInterfaces(SOURCE, [
        {
          element: "HTMLIdgInputElement",
          base: "HTMLStencilElement",
          component: "IdgInput",
          properties: ["spellcheck", "autocapitalize"],
        },
      ]),
    ).toBe(
      [
        '    interface HTMLIdgInputElement extends Components.IdgInput, Omit<HTMLStencilElement, "spellcheck" | "autocapitalize"> {',
        "    }",
        "    interface HTMLIdgButtonElement extends Components.IdgButton, HTMLStencilElement {",
        "    }",
      ].join("\n"),
    );
  });

  it("separates the interface a single element's declaration file holds from HTMLElement", () => {
    expect(
      separateElementInterfaces(PER_ELEMENT, [
        {
          element: "IdgInput",
          base: "HTMLElement",
          component: "IdgInput",
          properties: ["spellcheck"],
        },
      ]),
    ).toBe('interface IdgInput extends Components.IdgInput, Omit<HTMLElement, "spellcheck"> {}');
  });

  it("fails, naming the interface, when its declaration is not found exactly once", () => {
    const rule = {
      element: "HTMLIdgInputElement",
      base: "HTMLStencilElement",
      component: "IdgInput",
      properties: ["spellcheck"],
    };
    expect(() => separateElementInterfaces("", [rule])).toThrow(
      "HTMLIdgInputElement: expected its declaration once in the generated declarations, found 0",
    );
    expect(() => separateElementInterfaces(SOURCE + "\n" + SOURCE, [rule])).toThrow(
      "HTMLIdgInputElement: expected its declaration once in the generated declarations, found 2",
    );
  });

  it("leaves an already separated file as it is, so a second run changes nothing", () => {
    const rule = {
      element: "HTMLIdgInputElement",
      base: "HTMLStencilElement",
      component: "IdgInput",
      properties: ["spellcheck"],
    };
    const once = separateElementInterfaces(SOURCE, [rule]);
    expect(separateElementInterfaces(once, [rule])).toBe(once);
  });
});
