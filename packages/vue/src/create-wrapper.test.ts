// @vitest-environment happy-dom
import { createApp, h, nextTick, reactive, type App, type Component, type VNode } from "vue";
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
  value?: string;
  form?: string;
  onIdgChange?: (event: CustomEvent<{ value: string }>) => void;
  onIdgOpen?: (event: CustomEvent<void>) => void;
  onIdgInput?: (event: CustomEvent<{ value: string }>) => void;
}
interface FakeElement extends Omit<HTMLElement, "spellcheck"> {
  label?: string;
  disabled?: boolean;
  spellcheck?: string;
  items?: readonly string[];
  size?: string;
  value?: string;
}

let counter = 0;
const writes: string[] = [];

const PROPERTIES = ["label", "disabled", "spellcheck", "items", "size", "value"] as const;

function makeWrapper(
  options: {
    define?: () => void;
    model?: boolean;
    textModel?: boolean;
    disabledByDefault?: boolean;
  } = {},
) {
  counter += 1;
  const tag = `idg-fake-${String(counter)}`;
  const store = new WeakMap<object, Record<string, unknown>>();
  const defaults: Record<string, unknown> = {
    disabled: options.disabledByDefault === true,
    size: "md",
    value: "",
  };
  class Fake extends HTMLElement {}
  for (const name of PROPERTIES) {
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
  const component = createWrapper<FakeElement, FakeOwn, "value">({
    name: "IdgFake",
    tag,
    define: options.define ?? (() => undefined),
    properties: [...PROPERTIES],
    booleanProperties: ["disabled"],
    attributes: ["form"],
    events: { onIdgChange: "idgChange", onIdgOpen: "idgOpen", onIdgInput: "idgInput" },
    ...(options.model === true || options.textModel === true
      ? {
          model: {
            property: "value",
            event: options.textModel === true ? "idgInput" : "idgChange",
          } as const,
        }
      : {}),
  });
  return { tag, component };
}

let container: HTMLElement;
let app: App | undefined;
let problems: unknown[][];

beforeEach(() => {
  writes.length = 0;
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
  app?.unmount();
  app = undefined;
  container.remove();
  vi.restoreAllMocks();
});

type Slots = Record<string, () => VNode | VNode[] | string>;

/** Mounts a component whose props are read when it renders. */
function mount(
  component: Component,
  props: () => Record<string, unknown>,
  slots?: Slots,
): { element: Element } {
  app = createApp({ render: () => h(component, props(), slots) });
  app.mount(container);
  const element = container.firstElementChild;
  if (element === null) throw new Error("nothing was rendered");
  return { element };
}

// Props that change are given as reactive state of a parent.
function mountReactive<Props extends Record<string, unknown>>(
  component: Component,
  initial: Props,
  slots?: Slots,
): { element: Element; props: Props } {
  const props = reactive({ ...initial }) as Props;
  app = createApp({ render: () => h(component, { ...props }, slots) });
  app.mount(container);
  const element = container.firstElementChild;
  if (element === null) throw new Error("nothing was rendered");
  return { element, props };
}

function read(element: Element, name: string): unknown {
  return (element as unknown as Record<string, unknown>)[name];
}

describe("a wrapper", () => {
  it("renders the element, its default slot, and the attributes it does not own", () => {
    const { tag, component } = makeWrapper();
    const { element } = mount(
      component,
      () => ({ id: "a", "aria-label": "b", "data-test": "c", title: "d" }),
      { default: () => "inside" },
    );
    expect(element.localName).toBe(tag);
    expect(element.id).toBe("a");
    expect(element.getAttribute("aria-label")).toBe("b");
    expect(element.getAttribute("data-test")).toBe("c");
    expect(element.getAttribute("title")).toBe("d");
    expect(element.textContent).toBe("inside");
    expect(problems).toEqual([]);
  });

  it("defines the element when it is made, once", () => {
    const define = vi.fn();
    makeWrapper({ define });
    expect(define).toHaveBeenCalledTimes(1);
  });

  it("is named for the element, so that a tool shows which one it is", () => {
    const { component } = makeWrapper();
    expect((component as unknown as { name: string }).name).toBe("IdgFake");
  });
});

describe("properties", () => {
  it("are set as properties: a boolean false is false, not the attribute 'false'", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({ disabled: false, label: "Name" }));
    expect(read(element, "disabled")).toBe(false);
    expect(element.hasAttribute("disabled")).toBe(false);
    expect(read(element, "label")).toBe("Name");
    expect(element.hasAttribute("label")).toBe(false);
  });

  it("keep a string property a string: spellcheck='false' is the text, not a boolean", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({ spellcheck: "false" }));
    expect(read(element, "spellcheck")).toBe("false");
    expect(element.hasAttribute("spellcheck")).toBe(false);
  });

  it("take an object as itself", () => {
    const { component } = makeWrapper();
    const items = ["a", "b"];
    const { element } = mount(component, () => ({ items }));
    expect(read(element, "items")).toBe(items);
  });

  it("read a bare boolean attribute as true, as a template writes `<idg-x disabled>`", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({ disabled: "" }));
    expect(read(element, "disabled")).toBe(true);
  });

  it("are left alone when no prop is given: a boolean that is absent is not written as false", () => {
    const { component } = makeWrapper();
    mount(component, () => ({ id: "x" }));
    expect(writes).toEqual([]);
  });

  it("keep a boolean that the element is true by default, when no prop is given", () => {
    const { component } = makeWrapper({ disabledByDefault: true });
    const { element } = mount(component, () => ({ id: "x" }));
    expect((element as unknown as FakeElement).disabled).toBe(true);
    expect(writes).toEqual([]);
  });

  it("are written when the prop changes, and only then", async () => {
    const { component } = makeWrapper();
    const { element, props } = mountReactive(component, { label: "A", size: "lg" });
    expect(writes).toEqual(["label", "size"]);
    props.label = "B";
    await nextTick();
    expect(read(element, "label")).toBe("B");
    expect(writes).toEqual(["label", "size", "label"]);
  });

  it("put the element's own value back when a prop is no longer given", async () => {
    const { component } = makeWrapper();
    const { element, props } = mountReactive<{ size?: string }>(component, { size: "lg" });
    expect(read(element, "size")).toBe("lg");
    delete props.size;
    await nextTick();
    expect(read(element, "size")).toBe("md");
  });

  it("are written back after an event if the parent did not take the value, so that a prop is the truth", async () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({ label: "A" }));
    (element as unknown as { label: string }).label = "changed by the element";
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "x" } }));
    await nextTick();
    await nextTick();
    expect(read(element, "label")).toBe("A");
  });

  it("are not written back for a prop that was never given", async () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({}));
    (element as unknown as { label: string }).label = "kept";
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "x" } }));
    await nextTick();
    await nextTick();
    expect(read(element, "label")).toBe("kept");
  });
});

describe("attributes that the element owns (form, and a button's name)", () => {
  it("are set as attributes, never as the read-only property", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({ form: "newsletter" }));
    expect(element.getAttribute("form")).toBe("newsletter");
    expect(problems).toEqual([]);
  });

  it("are removed when the prop goes, and a true is the empty attribute", async () => {
    const { component } = makeWrapper();
    const { element, props } = mountReactive<{ form?: string | boolean }>(component, {
      form: "newsletter",
    });
    props.form = true;
    await nextTick();
    expect(element.getAttribute("form")).toBe("");
    delete props.form;
    await nextTick();
    expect(element.hasAttribute("form")).toBe(false);
  });
});

describe("class and style", () => {
  it("adds the classes to the element without taking away the ones the element gave itself", async () => {
    const { component } = makeWrapper();
    const { element, props } = mountReactive<{ class?: unknown }>(component, { class: "wide" });
    expect(element.classList.contains("wide")).toBe(true);
    element.classList.add("hydrated");
    props.class = ["tall", { narrow: true, short: false }];
    await nextTick();
    expect([...element.classList].sort()).toEqual(["hydrated", "narrow", "tall"]);
    delete props.class;
    await nextTick();
    expect([...element.classList]).toEqual(["hydrated"]);
  });

  it("passes style on", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({ style: { color: "red" } }));
    expect((element as HTMLElement).style.color).toBe("red");
  });
});

describe("events", () => {
  it("are emitted with the event, and a handler given as an on prop or a template listener hears them", () => {
    const { component } = makeWrapper();
    const heard: unknown[] = [];
    const { element } = mount(component, () => ({
      onIdgChange: (event: CustomEvent<{ value: string }>) => heard.push(event.detail.value),
    }));
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "a" } }));
    expect(heard).toEqual(["a"]);
    expect(problems).toEqual([]);
  });

  it("do not reach a handler from an element inside the wrapper, whose event bubbles up to it", () => {
    const { component } = makeWrapper();
    const heard: unknown[] = [];
    const { element } = mount(component, () => ({ onIdgChange: () => heard.push("heard") }), {
      default: () => h("span", { id: "inner" }),
    });
    element
      .querySelector("#inner")
      ?.dispatchEvent(new CustomEvent("idgChange", { bubbles: true, detail: { value: "x" } }));
    expect(heard).toEqual([]);
  });

  it("stop being heard when the component unmounts", () => {
    const { component } = makeWrapper();
    const heard: unknown[] = [];
    const removed: EventListenerOrEventListenerObject[] = [];
    const { element } = mount(component, () => ({ onIdgOpen: () => heard.push("open") }));
    // Vue ignores an emit of a component that is gone, so what is looked at is the element's own
    // listeners: each one it was given is taken off.
    vi.spyOn(element, "removeEventListener").mockImplementation((_type, listener) => {
      removed.push(listener);
    });
    element.dispatchEvent(new CustomEvent("idgOpen"));
    app?.unmount();
    app = undefined;
    element.dispatchEvent(new CustomEvent("idgOpen"));
    expect(heard).toEqual(["open"]);
    expect(removed).toHaveLength(3);
  });

  it("call the handler as it is now, not the one of the first render", async () => {
    const { component } = makeWrapper();
    const heard: string[] = [];
    const { element, props } = mountReactive<{ onIdgOpen: () => void }>(component, {
      onIdgOpen: () => heard.push("first"),
    });
    props.onIdgOpen = () => heard.push("second");
    await nextTick();
    element.dispatchEvent(new CustomEvent("idgOpen"));
    expect(heard).toEqual(["second"]);
  });

  it("add one listener per event, not one per render", async () => {
    const { component } = makeWrapper();
    const heard: string[] = [];
    const { element, props } = mountReactive<{ label: string; onIdgOpen: () => void }>(component, {
      label: "a",
      onIdgOpen: () => heard.push("open"),
    });
    props.label = "b";
    await nextTick();
    props.label = "c";
    await nextTick();
    element.dispatchEvent(new CustomEvent("idgOpen"));
    expect(heard).toEqual(["open"]);
  });
});

describe("v-model", () => {
  it("writes the model into the property, and reports what the element reports", async () => {
    const { component } = makeWrapper({ model: true });
    const updates: string[] = [];
    const { element, props } = mountReactive<{
      modelValue: string;
      "onUpdate:modelValue": (value: string) => void;
    }>(component, { modelValue: "a", "onUpdate:modelValue": (value) => updates.push(value) });
    expect(read(element, "value")).toBe("a");
    props.modelValue = "b";
    await nextTick();
    expect(read(element, "value")).toBe("b");
    (element as unknown as { value: string }).value = "typed";
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "typed" } }));
    expect(updates).toEqual(["typed"]);
    expect(problems).toEqual([]);
  });

  it("is also available under the property's own name: v-model:value", () => {
    const { component } = makeWrapper({ model: true });
    const updates: string[] = [];
    const { element } = mount(component, () => ({
      value: "a",
      "onUpdate:value": (value: string) => updates.push(value),
    }));
    expect(read(element, "value")).toBe("a");
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "b" } }));
    expect(updates).toEqual(["b"]);
    expect(problems).toEqual([]);
  });

  it("is two-way through a parent that keeps the state", async () => {
    const { component } = makeWrapper({ model: true });
    const model = reactive({ text: "start" });
    app = createApp({
      render: () =>
        h(component, {
          modelValue: model.text,
          "onUpdate:modelValue": (value: string) => {
            model.text = value;
          },
        }),
    });
    app.mount(container);
    const element = container.firstElementChild;
    if (element === null) throw new Error("nothing was rendered");
    (element as unknown as { value: string }).value = "from the element";
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "from the element" } }));
    await nextTick();
    expect(model.text).toBe("from the element");
    model.text = "from the parent";
    await nextTick();
    expect(read(element, "value")).toBe("from the parent");
  });

  it("puts the model's value back when the parent does not take what the element reports", async () => {
    const { component } = makeWrapper({ model: true });
    const { element } = mount(component, () => ({ modelValue: "kept" }));
    (element as unknown as { value: string }).value = "refused";
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "refused" } }));
    await nextTick();
    await nextTick();
    expect(read(element, "value")).toBe("kept");
  });

  it("ignores the event of an element inside it, which would otherwise be taken for its own", () => {
    const { component } = makeWrapper({ model: true });
    const updates: string[] = [];
    const { element } = mount(
      component,
      () => ({ modelValue: "a", "onUpdate:modelValue": (value: string) => updates.push(value) }),
      { default: () => h("span", { id: "inner" }) },
    );
    element
      .querySelector("#inner")
      ?.dispatchEvent(new CustomEvent("idgChange", { bubbles: true, detail: { value: "x" } }));
    expect(updates).toEqual([]);
  });

  it("still emits the event itself", () => {
    const { component } = makeWrapper({ model: true });
    const heard: unknown[] = [];
    const { element } = mount(component, () => ({
      onIdgChange: (event: CustomEvent<{ value: string }>) => heard.push(event.detail.value),
    }));
    element.dispatchEvent(new CustomEvent("idgChange", { detail: { value: "z" } }));
    expect(heard).toEqual(["z"]);
  });
});

describe("v-model with modifiers, on a text control", () => {
  /** A parent that keeps the state as `v-model` with these modifiers does. */
  function mountModel(modifiers: Record<string, true>, initial: unknown) {
    const { component } = makeWrapper({ textModel: true });
    const model = reactive<{ text: unknown }>({ text: initial });
    app = createApp({
      render: () =>
        h(component as Component, {
          modelValue: model.text,
          modelModifiers: modifiers,
          "onUpdate:modelValue": (value: unknown) => {
            model.text = value;
          },
        }),
    });
    app.mount(container);
    const element = container.firstElementChild;
    if (element === null) throw new Error("nothing was rendered");
    const type = async (text: string, event = "idgInput") => {
      (element as unknown as { value: string }).value = text;
      element.dispatchEvent(new CustomEvent(event, { detail: { value: text } }));
      await nextTick();
      await nextTick();
    };
    return { element, model, type };
  }

  it("never put the modifiers on the element as an attribute", () => {
    const { element } = mountModel({ trim: true }, "");
    expect(element.getAttributeNames()).not.toContain("modelmodifiers");
    expect(problems).toEqual([]);
  });

  it(".trim keeps the spaces the user types, and gives the parent the trimmed text", async () => {
    const { element, model, type } = mountModel({ trim: true }, "");
    await type("a b c ");
    expect(model.text).toBe("a b c");
    expect(read(element, "value")).toBe("a b c ");
  });

  it(".trim writes the trimmed text back to the field when the element commits, as Vue's own v-model does on change", async () => {
    const { element, model, type } = mountModel({ trim: true }, "");
    await type("a b ");
    expect(read(element, "value")).toBe("a b ");
    await type("a b ", "idgChange");
    expect(model.text).toBe("a b");
    expect(read(element, "value")).toBe("a b");
  });

  it(".lazy.trim gives the parent the trimmed text on commit, and leaves the field holding it", async () => {
    const { element, model, type } = mountModel({ lazy: true, trim: true }, "");
    await type(" x ");
    expect(model.text).toBe("");
    await type(" x ", "idgChange");
    expect(model.text).toBe("x");
    expect(read(element, "value")).toBe("x");
  });

  it(".trim still writes a value the parent changed to something else", async () => {
    const { element, model, type } = mountModel({ trim: true }, "");
    await type("abc ");
    model.text = "other";
    await nextTick();
    expect(read(element, "value")).toBe("other");
  });

  it(".number keeps the text typed, gives the parent a number, and keeps the element's value a string", async () => {
    const { element, model, type } = mountModel({ number: true }, "");
    await type("1.50");
    expect(model.text).toBe(1.5);
    expect(read(element, "value")).toBe("1.50");
    await type("1.");
    expect(model.text).toBe(1);
    expect(read(element, "value")).toBe("1.");
  });

  it(".number writes a number the parent sets as text, not as a number", async () => {
    const { element, model } = mountModel({ number: true }, "");
    model.text = 42;
    await nextTick();
    expect(read(element, "value")).toBe("42");
  });

  it(".lazy updates the model when the element commits (idgChange), not on each keystroke", async () => {
    const { model, type } = mountModel({ lazy: true }, "");
    await type("abc", "idgInput");
    expect(model.text).toBe("");
    await type("abc", "idgChange");
    expect(model.text).toBe("abc");
  });

  it(".lazy leaves the text typed and not yet committed, though the state is written back after the event", async () => {
    const { element, model, type } = mountModel({ lazy: true }, "start");
    await type("typing");
    expect(read(element, "value")).toBe("typing");
    expect(model.text).toBe("start");
  });

  it("without .lazy, the model follows each keystroke and not the commit", async () => {
    const { model, type } = mountModel({}, "");
    await type("abc", "idgChange");
    expect(model.text).toBe("");
    await type("abc", "idgInput");
    expect(model.text).toBe("abc");
  });

  it("accept the modifiers of v-model:value, under the property's own name", async () => {
    const { component } = makeWrapper({ textModel: true });
    const model = reactive({ text: "" });
    app = createApp({
      render: () =>
        h(component, {
          value: model.text,
          valueModifiers: { trim: true },
          "onUpdate:value": (value: string) => {
            model.text = value;
          },
        }),
    });
    app.mount(container);
    const element = container.firstElementChild as unknown as FakeElement & Element;
    element.value = "x y ";
    element.dispatchEvent(new CustomEvent("idgInput", { detail: { value: "x y " } }));
    await nextTick();
    await nextTick();
    expect(model.text).toBe("x y");
    expect(element.value).toBe("x y ");
    expect(element.getAttributeNames()).not.toContain("valuemodifiers");
  });
});

describe("v-model together with the property's own prop", () => {
  it("lets the explicit prop win, and says so in development, once", async () => {
    const { component } = makeWrapper({ model: true });
    const { element, props } = mountReactive<{ modelValue: string; value: string; id: string }>(
      component,
      { modelValue: "model", value: "explicit", id: "x" },
    );
    expect(read(element, "value")).toBe("explicit");
    props.id = "y";
    await nextTick();
    const warnings = problems.map((args) => String(args[0]));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("IdgFake");
    expect(warnings[0]).toContain("v-model");
    expect(warnings[0]).toContain("`value`");
  });

  it("is silent with only one of them", () => {
    const { component } = makeWrapper({ model: true });
    mount(component, () => ({ modelValue: "model" }));
    app?.unmount();
    mount(component, () => ({ value: "explicit" }));
    expect(problems).toEqual([]);
  });
});

describe("slots", () => {
  it("put the content of a named slot in the element's own slot, by the slot attribute", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({}), {
      default: () => [h("p", "body")],
      end: () => [h("b", "x"), h("i", "y")],
    });
    expect(element.innerHTML).toBe('<p>body</p><b slot="end">x</b><i slot="end">y</i>');
  });

  it("wrap text in a named slot, which has no element to carry the attribute", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({}), { end: () => "plain text" });
    expect(element.innerHTML).toBe('<span slot="end">plain text</span>');
  });

  it("reach into a fragment, as a v-for makes one, and keep the order", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({}), {
      footer: () => [
        h("div", { style: undefined }, "keep"),
        ...["a", "b"].map((text) => h("em", { key: text }, text)),
      ],
    });
    expect(element.innerHTML).toBe(
      '<div slot="footer">keep</div><em slot="footer">a</em><em slot="footer">b</em>',
    );
  });

  it("render no slot that the parent did not give", () => {
    const { component } = makeWrapper();
    const { element } = mount(component, () => ({}));
    expect(element.innerHTML).toBe("");
  });
});

describe("a template ref", () => {
  it("is the component, whose $el is the element", () => {
    const { tag, component } = makeWrapper();
    let instance: { $el: Element } | undefined;
    app = createApp({
      render: () =>
        h(component, {
          ref: (value: unknown) => {
            instance = value as { $el: Element } | undefined;
          },
        }),
    });
    app.mount(container);
    expect(instance?.$el.localName).toBe(tag);
    expect(instance?.$el).toBe(container.firstElementChild);
  });
});

describe("a template, with or without isCustomElement", () => {
  it.each([
    ["with no setting", undefined],
    ["when the app treats idg- tags as custom elements", (tag: string) => tag.startsWith("idg-")],
  ])("renders <IdgFake> with no warning, %s", (_name, isCustomElement) => {
    const { component } = makeWrapper({ model: true });
    const heard: string[] = [];
    app = createApp({
      components: { IdgFake: component },
      template: `<IdgFake id="t" label="L" disabled v-model="text" @idg-open="open">inside</IdgFake>`,
      data: () => ({ text: "v" }),
      methods: {
        open() {
          heard.push("open");
        },
      },
    });
    if (isCustomElement !== undefined) app.config.compilerOptions.isCustomElement = isCustomElement;
    app.mount(container);
    const element = container.firstElementChild;
    if (element === null) throw new Error("nothing was rendered");
    expect(element.id).toBe("t");
    expect(read(element, "label")).toBe("L");
    expect(read(element, "disabled")).toBe(true);
    expect(read(element, "value")).toBe("v");
    element.dispatchEvent(new CustomEvent("idgOpen"));
    expect(heard).toEqual(["open"]);
    expect(problems).toEqual([]);
  });
});
