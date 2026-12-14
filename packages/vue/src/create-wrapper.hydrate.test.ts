// @vitest-environment happy-dom
import { createApp, createSSRApp, h, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWrapper } from "./create-wrapper.ts";

interface Own {
  label?: string;
  disabled?: boolean;
  value?: string;
  onIdgChange?: (event: CustomEvent<{ value: string }>) => void;
}

// A component that, as Stencil's do, adds to its own host as soon as it is defined: a class and an
// attribute that the server's markup did not have, before Vue compares the two.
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
let problems: unknown[][];

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  problems = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    problems.push(args);
  });
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    problems.push(args);
  });
});

afterEach(() => {
  container.remove();
  vi.restoreAllMocks();
});

describe("hydrating the markup of a server", () => {
  it("raises no warning, keeps what the element added to itself, and ends with the props set", async () => {
    define("idg-hydrated");
    const component = createWrapper<HTMLElement, Own, "value">({
      name: "IdgHydrated",
      tag: "idg-hydrated",
      define: () => undefined,
      properties: ["label", "disabled", "value"],
      booleanProperties: ["disabled"],
      events: { onIdgChange: "idgChange" },
      model: { property: "value", event: "idgChange" },
    });
    const page = () =>
      h("form", [
        h(
          component,
          { id: "first", class: "wide", label: "Name", disabled: false, modelValue: "Ada" },
          {
            default: () => "inside",
            end: () => [h("b", "x")],
          },
        ),
        h(component, { id: "second" }),
      ]);
    const markup = await renderToString(createSSRApp({ render: page }));
    expect(markup).not.toContain("class=");
    container.innerHTML = markup;
    createSSRApp({ render: page }).mount(container);
    await nextTick();
    const first = container.querySelector("#first") as unknown as Record<string, unknown> & Element;
    expect(first.getAttribute("class")?.split(" ").sort()).toEqual(["hydrated", "wide"]);
    expect(first.label).toBe("Name");
    expect(first.disabled).toBe(false);
    expect(first.value).toBe("Ada");
    expect(first.innerHTML).toBe('inside<b slot="end">x</b>');
    expect(problems).toEqual([]);
  });

  it("is what a client render (no server) shows too", () => {
    define("idg-rendered");
    const component = createWrapper<HTMLElement, Own>({
      name: "IdgRendered",
      tag: "idg-rendered",
      define: () => undefined,
      properties: ["label"],
      events: { onIdgChange: "idgChange" },
    });
    createApp({ render: () => h(component, { id: "x", label: "L" }) }).mount(container);
    expect((container.firstElementChild as unknown as { label: string }).label).toBe("L");
    expect(problems).toEqual([]);
  });
});
