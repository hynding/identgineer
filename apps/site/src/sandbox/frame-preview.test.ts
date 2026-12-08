import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import type { CatalogueEntry, PropValue } from "./catalogue.ts";
import { drawPreview, type Preview } from "./frame-preview.ts";
import type { SandboxState } from "./state.ts";

const ENTRY: CatalogueEntry = {
  tag: "idg-sample",
  summary: "A sample.",
  group: "Controls",
  props: [
    {
      name: "variant",
      attribute: "variant",
      description: "",
      control: { kind: "choice", options: ["primary", "ghost"], optional: true },
    },
    { name: "open", attribute: "open", description: "", control: { kind: "boolean" } },
    { name: "rows", attribute: "rows", description: "", control: { kind: "number" } },
    { name: "headingText", attribute: "heading-text", description: "", control: { kind: "text" } },
  ],
  uncontrolled: [],
  events: [{ name: "idgPick", detail: "PickDetail" }],
  defaultSlot: true,
  namedSlots: [],
  start: { props: {}, slot: "" },
};

function root(): HTMLElement {
  const window = new Window({ url: "https://example.test/" });
  const element = window.document.createElement("div");
  window.document.body.append(element);
  return element as unknown as HTMLElement;
}

function state(props: Record<string, PropValue>, slot = "", tag = ENTRY.tag): SandboxState {
  return { tag, props, slot };
}

/** Draws the states one after another, as the frame does, and gives each preview and the root. */
function drawAll(states: readonly SandboxState[], events: [string, unknown][] = []) {
  const target = root();
  const previews: Preview[] = [];
  for (const next of states) {
    previews.push(
      drawPreview(target, ENTRY, next, previews.at(-1), (name, detail) => {
        events.push([name, detail]);
      }),
    );
  }
  return { target, previews };
}

describe("drawing the sandbox's preview", () => {
  it("draws the element with each property as its attribute and the slot as text, never markup", () => {
    const { target } = drawAll([
      state(
        { variant: "ghost", open: true, rows: 3, headingText: '<img src=x onerror="alert(1)">' },
        "<b>Save</b> & more",
      ),
    ]);
    expect(target.innerHTML).toBe(
      '<idg-sample variant="ghost" open="" rows="3" heading-text="<img src=x onerror=&quot;alert(1)&quot;>">&lt;b&gt;Save&lt;/b&gt; &amp; more</idg-sample>',
    );
    expect(target.querySelectorAll("img, b")).toHaveLength(0);
  });

  it('writes off as "false", which the components read as off', () => {
    const { target } = drawAll([state({ open: false })]);
    expect(target.innerHTML).toBe('<idg-sample open="false"></idg-sample>');
  });

  it("updates the same element when a property is set or changed, keeping what was done in it", () => {
    const { target, previews } = drawAll([
      state({ variant: "ghost" }, "One"),
      state({ variant: "primary", rows: 2 }, "One"),
    ]);
    expect(previews[1]?.element).toBe(previews[0]?.element);
    expect(target.innerHTML).toBe('<idg-sample variant="primary" rows="2">One</idg-sample>');
  });

  it("sets only the properties that changed from the state before, so what was done in the element stays", () => {
    const target = root();
    const first = drawPreview(
      target,
      ENTRY,
      state({ open: false, variant: "ghost" }),
      undefined,
      () => undefined,
    );
    // The visitor opens it, and the component writes so to its attribute.
    first.element.setAttribute("open", "");
    const set: [string, string][] = [];
    const setAttribute = first.element.setAttribute.bind(first.element);
    first.element.setAttribute = (name: string, value: string) => {
      set.push([name, value]);
      setAttribute(name, value);
    };
    const second = drawPreview(
      target,
      ENTRY,
      state({ open: false, variant: "primary" }),
      first,
      () => undefined,
    );
    expect(target.innerHTML).toBe('<idg-sample variant="primary" open=""></idg-sample>');
    // Its own property set as it already reads, which the component hears, and the state before
    // drawn again unchanged, which sets nothing.
    const third = drawPreview(
      target,
      ENTRY,
      state({ open: true, variant: "primary" }),
      second,
      () => undefined,
    );
    drawPreview(target, ENTRY, state({ open: true, variant: "primary" }), third, () => undefined);
    expect(set).toEqual([
      ["variant", "primary"],
      ["open", ""],
    ]);
    expect(target.innerHTML).toBe('<idg-sample variant="primary" open=""></idg-sample>');
  });

  it("draws a new element, without the attribute, when a property is unset", () => {
    const { target, previews } = drawAll([
      state({ variant: "ghost", open: true }),
      state({ variant: "ghost" }),
    ]);
    expect(previews[1]?.element).not.toBe(previews[0]?.element);
    expect(target.innerHTML).toBe('<idg-sample variant="ghost"></idg-sample>');
    expect(target.children).toHaveLength(1);
  });

  it("replaces the slot's text, and empties it", () => {
    const { target } = drawAll([state({}, "One"), state({}, "Two")]);
    expect(target.innerHTML).toBe("<idg-sample>Two</idg-sample>");
    const emptied = drawAll([state({}, "One"), state({}, "")]);
    expect(emptied.target.innerHTML).toBe("<idg-sample></idg-sample>");
  });

  it("draws a new element for another component", () => {
    const { target, previews } = drawAll([state({}, "", "idg-sample"), state({}, "", "idg-other")]);
    expect(previews[1]?.element).not.toBe(previews[0]?.element);
    expect(target.innerHTML).toBe("<idg-other></idg-other>");
  });

  it("reports each declared event of the element drawn, once, with its detail", () => {
    const events: [string, unknown][] = [];
    const { previews } = drawAll([state({}), state({ rows: 1 }), state({})], events);
    const window = previews[0]?.element.ownerDocument.defaultView;
    const fire = (preview: Preview | undefined, name: string) => {
      preview?.element.dispatchEvent(
        new (window as unknown as typeof globalThis).CustomEvent(name, { detail: { id: 1 } }),
      );
    };
    // Kept through a change, listened to once; an event it does not declare is not reported.
    fire(previews[1], "idgPick");
    fire(previews[2], "idgPick");
    fire(previews[2], "click");
    expect(previews[1]?.element).toBe(previews[0]?.element);
    expect(events).toEqual([
      ["idgPick", { id: 1 }],
      ["idgPick", { id: 1 }],
    ]);
  });
});
