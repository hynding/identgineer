// @vitest-environment happy-dom
import { act, createElement, createRef, StrictMode, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWrapper } from "./create-wrapper.ts";

// A stand-in for a Stencil element: its properties are accessors of the prototype, as Stencil's are,
// and `spellcheck` is a string, as it is on idg-input.
interface FakeOwn {
  label?: string;
  disabled?: boolean;
  spellcheck?: string;
  items?: readonly string[];
  size?: string;
  form?: string;
  onIdgChange?: (event: CustomEvent<string>) => void;
  onIdgOpen?: (event: CustomEvent<void>) => void;
}
interface FakeElement extends Omit<HTMLElement, "spellcheck"> {
  label?: string;
  disabled?: boolean;
  spellcheck?: string;
  items?: readonly string[];
  size?: string;
}

let counter = 0;
const writes: string[] = [];

function makeWrapper(define: () => void = () => undefined) {
  counter += 1;
  const tag = `idg-fake-${String(counter)}`;
  const store = new WeakMap<object, Record<string, unknown>>();
  const defaults: Record<string, unknown> = { disabled: false, size: "md" };
  class Fake extends HTMLElement {}
  for (const name of ["label", "disabled", "spellcheck", "items", "size"]) {
    Object.defineProperty(Fake.prototype, name, {
      get(this: object) {
        const own = store.get(this) ?? {};
        return name in own ? own[name] : defaults[name];
      },
      set(this: object, value: unknown) {
        writes.push(name);
        store.set(this, { ...store.get(this), [name]: value });
      },
    });
  }
  // As on a form-associated element, `form` reads the form the element is in and cannot be set.
  Object.defineProperty(Fake.prototype, "form", { get: () => null });
  customElements.define(tag, Fake);
  const component = createWrapper<FakeElement, FakeOwn>({
    tag,
    define,
    properties: ["label", "disabled", "spellcheck", "items", "size"],
    attributes: ["form"],
    events: { onIdgChange: "idgChange", onIdgOpen: "idgOpen" },
  });
  return { tag, component };
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  writes.length = 0;
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function render(node: ReactNode): void {
  act(() => {
    root.render(node);
  });
}

function host(tag: string): FakeElement {
  const found = container.querySelector(tag);
  if (found === null) throw new Error(`no <${tag}> was rendered`);
  return found as FakeElement;
}

describe("properties", () => {
  it("sets a property as a property, never as an attribute", () => {
    const { tag, component } = makeWrapper();
    const items = ["a", "b"];
    render(createElement(component, { label: "Name", disabled: true, items }));
    const element = host(tag);
    expect(element.label).toBe("Name");
    expect(element.disabled).toBe(true);
    expect(element.items).toBe(items);
    expect(element.getAttributeNames()).toEqual([]);
  });

  it("sets a boolean false as false, where the attribute 'false' would read as true", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { disabled: false }));
    expect(host(tag).disabled).toBe(false);
    expect(host(tag).hasAttribute("disabled")).toBe(false);
  });

  it("sets the string 'false' of a string property as the string", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { spellcheck: "false" }));
    expect(host(tag).spellcheck).toBe("false");
    expect(host(tag).hasAttribute("spellcheck")).toBe(false);
  });

  it("changes a property when the prop changes, and writes nothing when it has not", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { label: "One" }));
    render(createElement(component, { label: "Two" }));
    expect(host(tag).label).toBe("Two");
    writes.length = 0;
    render(createElement(component, { label: "Two" }));
    expect(writes).toEqual([]);
  });

  it("writes a value again when the element no longer holds it (the prop is the truth)", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { label: "" }));
    host(tag).label = "typed by the element";
    render(createElement(component, { label: "" }));
    expect(host(tag).label).toBe("");
  });

  it("gives a property the element's own default back when its prop is removed", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { size: "lg", disabled: true }));
    expect(host(tag).size).toBe("lg");
    render(createElement(component, {}));
    expect(host(tag).size).toBe("md");
    expect(host(tag).disabled).toBe(false);
  });

  it("leaves a property alone that was never given", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, {}));
    expect(host(tag).size).toBe("md");
    expect(writes).toEqual([]);
  });
});

describe("attributes of the element that are no properties", () => {
  it("sets the attribute, and no property of that name", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { form: "f2" }));
    expect(host(tag).getAttribute("form")).toBe("f2");
    expect(Object.hasOwn(host(tag), "form")).toBe(false);
  });

  it("changes the attribute with the prop, and removes it when the prop is gone or undefined", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { form: "f2" }));
    render(createElement(component, { form: "f3" }));
    expect(host(tag).getAttribute("form")).toBe("f3");
    render(createElement(component, { form: undefined }));
    expect(host(tag).hasAttribute("form")).toBe(false);
    render(createElement(component, { form: "f4" }));
    render(createElement(component, {}));
    expect(host(tag).hasAttribute("form")).toBe(false);
  });

  it("does not touch an attribute that the wrapper was never given", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, {}));
    host(tag).setAttribute("form", "set by someone else");
    render(createElement(component, { label: "x" }));
    expect(host(tag).getAttribute("form")).toBe("set by someone else");
  });
});

describe("events", () => {
  it("calls the handler with the event the element dispatched", () => {
    const { tag, component } = makeWrapper();
    const onIdgChange = vi.fn();
    render(createElement(component, { onIdgChange }));
    const event = new CustomEvent("idgChange", { detail: "x" });
    host(tag).dispatchEvent(event);
    expect(onIdgChange).toHaveBeenCalledExactlyOnceWith(event);
  });

  it("does not hand an on prop to the element as a property or attribute", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { onIdgChange: () => undefined }));
    expect(host(tag).getAttributeNames()).toEqual([]);
  });

  it("calls the latest handler, without listening again", () => {
    const { tag, component } = makeWrapper();
    const add = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const first = vi.fn();
    const second = vi.fn();
    render(createElement(component, { onIdgChange: first }));
    const listening = add.mock.calls.filter(([type]) => type === "idgChange").length;
    render(createElement(component, { onIdgChange: second }));
    host(tag).dispatchEvent(new CustomEvent("idgChange"));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(add.mock.calls.filter(([type]) => type === "idgChange")).toHaveLength(listening);
    add.mockRestore();
  });

  it("ignores an event that has no handler, and one whose handler was removed", () => {
    const { tag, component } = makeWrapper();
    const onIdgChange = vi.fn();
    render(createElement(component, { onIdgChange }));
    render(createElement(component, {}));
    host(tag).dispatchEvent(new CustomEvent("idgChange"));
    host(tag).dispatchEvent(new CustomEvent("idgOpen"));
    expect(onIdgChange).not.toHaveBeenCalled();
  });

  it("removes its listeners when it unmounts", () => {
    const { tag, component } = makeWrapper();
    const onIdgChange = vi.fn();
    render(createElement(component, { onIdgChange }));
    const element = host(tag);
    const remove = vi.spyOn(element, "removeEventListener");
    render(null);
    expect(remove.mock.calls.map(([type]) => type).sort()).toEqual(["idgChange", "idgOpen"]);
    element.dispatchEvent(new CustomEvent("idgChange"));
    expect(onIdgChange).not.toHaveBeenCalled();
  });

  it("listens once under StrictMode, which mounts effects twice", () => {
    const { tag, component } = makeWrapper();
    const onIdgChange = vi.fn();
    render(createElement(StrictMode, null, createElement(component, { onIdgChange })));
    host(tag).dispatchEvent(new CustomEvent("idgChange"));
    expect(onIdgChange).toHaveBeenCalledOnce();
  });
});

describe("refs", () => {
  it("gives an object ref the element, and null when it unmounts", () => {
    const { tag, component } = makeWrapper();
    const ref = createRef<FakeElement>();
    render(createElement(component, { ref }));
    expect(ref.current).toBe(host(tag));
    render(null);
    expect(ref.current).toBeNull();
  });

  it("calls a callback ref with the element, then null", () => {
    const { tag, component } = makeWrapper();
    const calls: (FakeElement | null)[] = [];
    const ref: Ref<FakeElement> = (node) => {
      calls.push(node);
    };
    render(createElement(component, { ref }));
    const element = host(tag);
    render(null);
    expect(calls).toEqual([element, null]);
  });

  it("calls the cleanup a callback ref returns, and not the ref with null, when it unmounts", () => {
    const { tag, component } = makeWrapper();
    const calls: string[] = [];
    const ref: Ref<FakeElement> = (node) => {
      calls.push(node === null ? "null" : "element");
      return () => {
        calls.push("cleanup");
      };
    };
    render(createElement(component, { ref }));
    expect(host(tag)).toBeInstanceOf(HTMLElement);
    render(null);
    expect(calls).toEqual(["element", "cleanup"]);
  });

  it("cleans up the old callback ref and calls the new one when the ref changes", () => {
    const { tag, component } = makeWrapper();
    const calls: string[] = [];
    const named = (name: string): Ref<FakeElement> => {
      return () => {
        calls.push(`${name} set`);
        return () => {
          calls.push(`${name} cleanup`);
        };
      };
    };
    render(createElement(component, { ref: named("a") }));
    render(createElement(component, { ref: named("b") }));
    expect(host(tag)).toBeInstanceOf(HTMLElement);
    render(null);
    expect(calls).toEqual(["a set", "a cleanup", "b set", "b cleanup"]);
  });

  it("gives a ref that returns nothing null when the ref changes, as React 18 does", () => {
    const { component } = makeWrapper();
    const first: (FakeElement | null)[] = [];
    const second: (FakeElement | null)[] = [];
    render(createElement(component, { ref: (node: FakeElement | null) => void first.push(node) }));
    render(createElement(component, { ref: (node: FakeElement | null) => void second.push(node) }));
    expect(first.map((node) => node === null)).toEqual([false, true]);
    expect(second.map((node) => node === null)).toEqual([false]);
  });

  it("keeps the pairs of a callback ref with a cleanup under StrictMode", () => {
    const { component } = makeWrapper();
    let open = 0;
    let closed = 0;
    const ref: Ref<FakeElement> = () => {
      open += 1;
      return () => {
        closed += 1;
      };
    };
    render(createElement(StrictMode, null, createElement(component, { ref })));
    expect(open - closed).toBe(1);
    render(null);
    expect(open).toBe(closed);
  });

  it("gives the element's own methods through the ref", () => {
    const { component } = makeWrapper();
    const ref = createRef<FakeElement>();
    render(createElement(component, { ref }));
    expect(ref.current?.focus).toBeTypeOf("function");
  });
});

describe("children, slots and attributes", () => {
  it("renders children, with a slot attribute on a child as written", () => {
    const { tag, component } = makeWrapper();
    render(
      createElement(
        component,
        null,
        createElement("span", { slot: "end" }, "after"),
        createElement("em", null, "text"),
      ),
    );
    expect(host(tag).innerHTML).toBe('<span slot="end">after</span><em>text</em>');
  });

  it("passes the attributes the element does not own through to the element", () => {
    const { tag, component } = makeWrapper();
    render(
      createElement(component, {
        id: "subject",
        slot: "start",
        "aria-label": "Subject",
        "data-test": "x",
        style: { color: "red" },
        label: "not an attribute",
      }),
    );
    const element = host(tag);
    expect(element.id).toBe("subject");
    expect(element.getAttribute("slot")).toBe("start");
    expect(element.getAttribute("aria-label")).toBe("Subject");
    expect(element.getAttribute("data-test")).toBe("x");
    expect(element.style.color).toBe("red");
    expect(element.hasAttribute("label")).toBe(false);
  });

  it("calls a React event handler such as onClick", () => {
    const { tag, component } = makeWrapper();
    const onClick = vi.fn();
    render(createElement(component, { onClick }));
    act(() => {
      host(tag).click();
    });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("adds className as classes and keeps the classes the element gave itself", () => {
    const { tag, component } = makeWrapper();
    render(createElement(component, { className: "one two" }));
    host(tag).classList.add("hydrated");
    expect([...host(tag).classList]).toEqual(["one", "two", "hydrated"]);
    render(createElement(component, { className: "two three" }));
    expect([...host(tag).classList].sort()).toEqual(["hydrated", "three", "two"]);
    render(createElement(component, {}));
    expect([...host(tag).classList]).toEqual(["hydrated"]);
  });

  it("gives the wrapper a display name", () => {
    const { tag, component } = makeWrapper();
    expect(component.displayName).toBe(tag);
  });
});

describe("defining the element", () => {
  it("defines the element when the wrapper is made, where there is a registry", () => {
    const define = vi.fn();
    makeWrapper(define);
    expect(define).toHaveBeenCalledOnce();
  });

  it("makes elements apart that do not share what they were given", () => {
    const { tag, component } = makeWrapper();
    render(
      createElement(
        "div",
        null,
        createElement(component, { label: "a" }),
        createElement(component, { label: "b" }),
      ),
    );
    expect([...container.querySelectorAll<FakeElement>(tag)].map((found) => found.label)).toEqual([
      "a",
      "b",
    ]);
  });
});
