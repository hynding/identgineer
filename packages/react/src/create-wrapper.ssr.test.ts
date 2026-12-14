// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createWrapper } from "./create-wrapper.ts";

interface Own {
  label?: string;
  onIdgChange?: (event: CustomEvent<string>) => void;
}

describe("on a server, with no DOM", () => {
  it("has no custom element registry, which is what these tests stand on", () => {
    expect(typeof customElements).toBe("undefined");
    expect(typeof document).toBe("undefined");
  });

  it("makes a wrapper without defining the element, and without throwing", () => {
    const define = vi.fn();
    expect(() =>
      createWrapper<object, Own>({
        tag: "idg-fake",
        define,
        properties: ["label"],
        events: { onIdgChange: "idgChange" },
      }),
    ).not.toThrow();
    expect(define).not.toHaveBeenCalled();
  });

  it("renders the tag with its children and attributes, and no properties or handlers", () => {
    const component = createWrapper<object, Own>({
      tag: "idg-fake",
      define: () => undefined,
      properties: ["label"],
      events: { onIdgChange: "idgChange" },
    });
    const markup = renderToString(
      createElement(
        component,
        { label: "Name", onIdgChange: () => undefined, id: "a", "aria-label": "b" },
        "inside",
      ),
    );
    expect(markup).toBe('<idg-fake id="a" aria-label="b">inside</idg-fake>');
    expect(renderToStaticMarkup(createElement(component, { label: "x" }))).toBe(
      "<idg-fake></idg-fake>",
    );
  });
});
