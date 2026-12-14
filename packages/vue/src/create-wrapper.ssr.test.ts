// @vitest-environment node
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";
import { createWrapper } from "./create-wrapper.ts";

interface Own {
  label?: string;
  disabled?: boolean;
  value?: string;
  onIdgChange?: (event: CustomEvent<{ value: string }>) => void;
}

function wrapper() {
  return createWrapper<object, Own, "value">({
    name: "IdgFake",
    tag: "idg-fake",
    define: () => undefined,
    properties: ["label", "disabled", "value"],
    booleanProperties: ["disabled"],
    events: { onIdgChange: "idgChange" },
    model: { property: "value", event: "idgChange" },
  });
}

async function render(component: ReturnType<typeof wrapper>, props: object, text?: string) {
  const app = createSSRApp({
    render: () => h(component, props, text === undefined ? undefined : { default: () => text }),
  });
  return renderToString(app);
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
        name: "IdgFake",
        tag: "idg-fake",
        define,
        properties: ["label"],
        events: { onIdgChange: "idgChange" },
      }),
    ).not.toThrow();
    expect(define).not.toHaveBeenCalled();
  });

  it("renders the tag with its children and attributes, and no properties, model or handlers", async () => {
    const markup = await render(
      wrapper(),
      {
        label: "Name",
        disabled: false,
        modelValue: "typed",
        onIdgChange: () => undefined,
        "onUpdate:modelValue": () => undefined,
        id: "a",
        "aria-label": "b",
      },
      "inside",
    );
    expect(markup).toBe('<idg-fake id="a" aria-label="b">inside</idg-fake>');
  });

  it("renders the element alone when it has nothing", async () => {
    expect(await render(wrapper(), {})).toBe("<idg-fake></idg-fake>");
  });

  it("leaves a class to the browser, where the classes the element adds to itself are kept", async () => {
    expect(await render(wrapper(), { class: "wide" })).toBe("<idg-fake></idg-fake>");
  });

  it("warns of nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await render(wrapper(), { label: "x", modelValue: "y" }, "z");
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
