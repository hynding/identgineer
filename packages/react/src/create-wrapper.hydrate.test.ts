// @vitest-environment happy-dom
import { act, createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWrapper } from "./create-wrapper.ts";

interface Own {
  label?: string;
  disabled?: boolean;
  onIdgChange?: (event: CustomEvent<string>) => void;
}

// A component that, as Stencil's do, adds to its own host as soon as it is defined: a class and an
// attribute that the server's markup did not have, before React compares the two.
function define(tag: string): void {
  class Reflecting extends HTMLElement {
    connectedCallback(): void {
      this.classList.add("hydrated");
      this.setAttribute("data-ready", "");
    }
  }
  customElements.define(tag, Reflecting);
}

let container: HTMLElement;
let errors: unknown[][];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  errors = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args);
  });
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    errors.push(args);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  container.remove();
});

describe("hydrating what a server rendered", () => {
  it("raises no warning when the element has changed its own host, and ends with the props set", () => {
    // The wrapper is made on a server first, where nothing is defined, and then in the browser.
    const tag = "idg-hydrated-fake";
    const make = () =>
      createWrapper<HTMLElement, Own>({
        tag,
        define: () => {
          if (customElements.get(tag) === undefined) define(tag);
        },
        properties: ["label", "disabled"],
        events: { onIdgChange: "idgChange" },
      });
    const serverMarkup = renderToString(
      createElement(make(), { id: "a", label: "Name", className: "wide" }, "inside"),
    );
    expect(serverMarkup).toBe('<idg-hydrated-fake id="a">inside</idg-hydrated-fake>');
    container.innerHTML = serverMarkup;
    const element = container.querySelector(tag);
    if (element === null) throw new Error("no element");
    // The element is defined and upgraded before React compares, and has added to its own host.
    element.classList.add("hydrated");
    element.setAttribute("data-ready", "");

    act(() => {
      hydrateRoot(
        container,
        createElement(
          make(),
          { id: "a", label: "Name", disabled: false, className: "wide" },
          "inside",
        ),
      );
    });
    expect(errors).toEqual([]);
    expect(Reflect.get(element, "label")).toBe("Name");
    expect(Reflect.get(element, "disabled")).toBe(false);
    expect([...element.classList].sort()).toEqual(["hydrated", "wide"]);
    expect(element.getAttribute("data-ready")).toBe("");
  });
});
