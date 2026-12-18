import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import type { Catalogue, CatalogueEntry, PropValue } from "./catalogue.ts";
import { drawPreview, type Preview } from "./frame-preview.ts";
import type { SlotContent, SlotNode } from "./slot-content.ts";
import type { SandboxState } from "./state.ts";
import { CATALOGUE as COMPONENTS } from "./test-catalogue.ts";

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
  slots: [
    { name: "", description: "", content: "flow" },
    { name: "footer", description: "", content: "actions" },
    { name: "header", description: "", content: "flow" },
    { name: "media", description: "", reason: "None." },
  ],
  start: { props: {}, slots: {} },
};

/** The sample's catalogue, with the components its slots take. */
const CATALOGUE: Catalogue = {
  components: [ENTRY, { ...ENTRY, tag: "idg-other" }, ...COMPONENTS.components],
};

const element = (tag: string, props: Record<string, PropValue> = {}, ...children: SlotNode[]) =>
  ({ tag, props, children }) as SlotNode;

/** What the element holds for a name as a property, which a component's own is. */
function propertyOf(element: Element | null, name: string): unknown {
  return (element as unknown as Record<string, unknown> | null)?.[name];
}

function root(): HTMLElement {
  const window = new Window({ url: "https://example.test/" });
  const element = window.document.createElement("div");
  window.document.body.append(element);
  return element as unknown as HTMLElement;
}

function state(
  props: Record<string, PropValue>,
  slots: SlotContent | string = {},
  tag = ENTRY.tag,
): SandboxState {
  return { tag, props, slots: typeof slots === "string" ? { "": [slots] } : slots };
}

/** Draws the states one after another, as the frame does, and gives each preview and the root. */
function drawAll(states: readonly SandboxState[], events: [string, unknown][] = []) {
  const target = root();
  const previews: Preview[] = [];
  for (const next of states) {
    previews.push(
      drawPreview(
        target,
        ENTRY,
        next,
        previews.at(-1),
        (name, detail) => {
          events.push([name, detail]);
        },
        CATALOGUE,
      ),
    );
  }
  return { target, previews };
}

describe("drawing the sandbox's preview", () => {
  it("draws the element with each property as its attribute, a boolean as its property, and the slot as text, never markup", () => {
    const { target } = drawAll([
      state(
        { variant: "ghost", open: true, rows: 3, headingText: '<img src=x onerror="alert(1)">' },
        "<b>Save</b> & more",
      ),
    ]);
    expect(target.innerHTML).toBe(
      '<idg-sample variant="ghost" rows="3" heading-text="<img src=x onerror=&quot;alert(1)&quot;>">&lt;b&gt;Save&lt;/b&gt; &amp; more</idg-sample>',
    );
    expect(propertyOf(target.firstElementChild, "open")).toBe(true);
    expect(target.querySelectorAll("img, b")).toHaveLength(0);
  });

  it("sets off as the property false and writes no attribute, which a form control reads as on", () => {
    const { target } = drawAll([state({ open: false })]);
    expect(target.innerHTML).toBe("<idg-sample></idg-sample>");
    expect(propertyOf(target.firstElementChild, "open")).toBe(false);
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
      CATALOGUE,
    );
    // The visitor opens it, and the component writes so to its property.
    (first.element as unknown as Record<string, unknown>).open = true;
    const set: [string, unknown][] = [];
    const setAttribute = first.element.setAttribute.bind(first.element);
    first.element.setAttribute = (name: string, value: string) => {
      set.push([name, value]);
      setAttribute(name, value);
    };
    Object.defineProperty(first.element, "open", {
      configurable: true,
      get: () => true,
      set: (value: unknown) => {
        set.push(["open", value]);
      },
    });
    const second = drawPreview(
      target,
      ENTRY,
      state({ open: false, variant: "primary" }),
      first,
      () => undefined,
      CATALOGUE,
    );
    expect(target.innerHTML).toBe('<idg-sample variant="primary"></idg-sample>');
    // Its own property set as it already reads, which the component hears, and the state before
    // drawn again unchanged, which sets nothing.
    const third = drawPreview(
      target,
      ENTRY,
      state({ open: true, variant: "primary" }),
      second,
      () => undefined,
      CATALOGUE,
    );
    drawPreview(
      target,
      ENTRY,
      state({ open: true, variant: "primary" }),
      third,
      () => undefined,
      CATALOGUE,
    );
    expect(set).toEqual([
      ["variant", "primary"],
      ["open", true],
    ]);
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
    const emptied = drawAll([state({}, "One"), state({})]);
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
    // Kept through a change, listened to once; an event it does not declare is not reported, nor
    // one the element fires once it is taken out of the preview.
    fire(previews[1], "idgPick");
    fire(previews[2], "idgPick");
    fire(previews[2], "click");
    expect(previews[1]?.element).toBe(previews[0]?.element);
    expect(events).toEqual([["idgPick", { id: 1 }]]);
    const kept: [string, unknown][] = [];
    const twice = drawAll([state({}), state({ rows: 1 })], kept);
    fire(twice.previews[1], "idgPick");
    expect(kept).toEqual([["idgPick", { id: 1 }]]);
  });
});

describe("drawing the slots' content", () => {
  const card: SlotContent = {
    "": [
      "Hello <b>",
      element("strong", {}, "bold ", element("em", {}, "and leaning")),
      element("br"),
      element("ul", {}, element("li", {}, "One"), element("li", {})),
      element(
        "idg-accordion-item",
        { heading: "Shipping", open: false },
        element("p", {}, "Fast ", element("idg-link", { href: "/a/?b=1&c" }, "more")),
      ),
    ],
    footer: [element("idg-button", { variant: "ghost", disabled: true }, "Buy")],
    header: ["New", element("idg-badge", { variant: "success" }, "Hot")],
  };

  it("draws each slot's tree with its elements, their properties as attributes and its text as text, and gives each node of a named slot its slot", () => {
    const { target } = drawAll([state({ variant: "ghost" }, card)]);
    expect(target.innerHTML).toBe(
      [
        '<idg-sample variant="ghost">',
        "Hello &lt;b&gt;",
        "<strong>bold <em>and leaning</em></strong>",
        "<br>",
        "<ul><li>One</li><li></li></ul>",
        '<idg-accordion-item heading="Shipping"><p>Fast <idg-link href="/a/?b=1&amp;c">more</idg-link></p></idg-accordion-item>',
        '<idg-button variant="ghost" slot="footer">Buy</idg-button>',
        '<span slot="header">New</span>',
        '<idg-badge variant="success" slot="header">Hot</idg-badge>',
        "</idg-sample>",
      ].join(""),
    );
    expect(target.querySelectorAll("b, script, img")).toHaveLength(0);
  });

  it("sets on an element only the properties its component's controls take, by their attributes, whatever the tree holds", () => {
    const hostile = element("idg-badge", {
      variant: "success",
      onclick: "alert(1)",
      slot: "media",
      style: "position: fixed",
    });
    const { target } = drawAll([
      state({}, { "": [element("strong", { onclick: "alert(1)", id: "x" }, "x"), hostile] }),
    ]);
    expect(target.innerHTML).toBe(
      '<idg-sample><strong>x</strong><idg-badge variant="success"></idg-badge></idg-sample>',
    );
  });

  it("changes a slot's text in place, keeping every element of it and of the other slots", () => {
    const after: SlotContent = {
      ...card,
      "": [
        "Goodbye",
        element("strong", {}, "bold ", element("em", {}, "and upright")),
        element("br"),
        element("ul", {}, element("li", {}, "Uno"), element("li", {})),
        element(
          "idg-accordion-item",
          { heading: "Shipping", open: false },
          element("p", {}, "Slow ", element("idg-link", { href: "/a/?b=1&c" }, "less")),
        ),
      ],
    };
    const target = root();
    const first = drawPreview(
      target,
      ENTRY,
      state({}, card),
      undefined,
      () => undefined,
      CATALOGUE,
    );
    const kept = [...first.element.querySelectorAll("*")];
    const texts = [...first.element.childNodes].filter((node) => node.nodeType === 3);
    // The visitor closes the accordion's item, which writes so to its attribute.
    first.element.querySelector("idg-accordion-item")?.setAttribute("open", "");
    drawPreview(target, ENTRY, state({}, after), first, () => undefined, CATALOGUE);
    // The same nodes, not equal ones.
    const now = [...first.element.querySelectorAll("*")];
    expect(now.length).toBe(kept.length);
    expect(now.every((node, index) => node === kept[index])).toBe(true);
    const textsNow = [...first.element.childNodes].filter((node) => node.nodeType === 3);
    expect(textsNow.every((node, index) => node === texts[index])).toBe(true);
    expect(target.innerHTML).toContain("Goodbye<strong>bold <em>and upright</em></strong>");
    expect(target.innerHTML).toContain('<idg-accordion-item heading="Shipping" open="">');
    expect(target.innerHTML).toContain("<ul><li>Uno</li><li></li></ul>");
    expect(target.innerHTML).toContain("<p>Slow <idg-link");
  });

  it("writes only the text that changed, so the rest of the preview sees no change", () => {
    const target = root();
    const first = drawPreview(
      target,
      ENTRY,
      state({}, card),
      undefined,
      () => undefined,
      CATALOGUE,
    );
    const changed: string[] = [];
    const window = target.ownerDocument.defaultView;
    if (window === null) throw new Error("The test's document has no window.");
    const observer = new window.MutationObserver((records) => {
      for (const record of records) changed.push(record.target.textContent ?? "");
    });
    observer.observe(target, { characterData: true, subtree: true, childList: true });
    drawPreview(
      target,
      ENTRY,
      state({}, { ...card, header: ["Old", element("idg-badge", { variant: "success" }, "Hot")] }),
      first,
      () => undefined,
      CATALOGUE,
    );
    for (const record of observer.takeRecords()) changed.push(record.target.textContent ?? "");
    observer.disconnect();
    expect(changed).toEqual(["Old"]);
  });

  it("replaces only the slot whose tree changed, where its nodes were, and keeps the element and the other slots' nodes", () => {
    const target = root();
    const first = drawPreview(
      target,
      ENTRY,
      state({ open: true }, card),
      undefined,
      () => undefined,
      CATALOGUE,
    );
    first.element.setAttribute("open", "false");
    const footer = first.element.querySelector("idg-button");
    const header = first.element.querySelector("idg-badge");
    const body = first.element.querySelector("idg-accordion-item");
    const second = drawPreview(
      target,
      ENTRY,
      state({ open: true }, { ...card, footer: [element("idg-link", { href: "/b/" }, "Or this")] }),
      first,
      () => undefined,
      CATALOGUE,
    );
    expect(second.element).toBe(first.element);
    expect(first.element.getAttribute("open")).toBe("false");
    expect(first.element.querySelector("idg-button")).toBeNull();
    expect(first.element.querySelector("idg-badge")).toBe(header);
    expect(first.element.querySelector("idg-accordion-item")).toBe(body);
    expect(footer?.isConnected).toBe(false);
    expect(
      [...first.element.children].map((child) => `${child.localName}:${child.slot}`).slice(-3),
    ).toEqual(["idg-link:footer", "span:header", "idg-badge:header"]);
    // Emptied, given content again, and a block moved: each where it belongs, the rest kept.
    const third = drawPreview(
      target,
      ENTRY,
      state({ open: true }, { "": card[""] ?? [], header: card.header ?? [] }),
      second,
      () => undefined,
      CATALOGUE,
    );
    const fourth = drawPreview(
      target,
      ENTRY,
      state(
        { open: true },
        { ...card, header: [...(card.header ?? [])].reverse(), footer: ["x"] as SlotNode[] },
      ),
      third,
      () => undefined,
      CATALOGUE,
    );
    expect(fourth.element).toBe(first.element);
    expect(first.element.querySelector("idg-accordion-item")).toBe(body);
    expect(
      [...first.element.childNodes].slice(-3).map((node) => (node as Element).outerHTML),
    ).toEqual([
      '<span slot="footer">x</span>',
      '<idg-badge variant="success" slot="header">Hot</idg-badge>',
      '<span slot="header">New</span>',
    ]);
  });

  it("draws an empty text of a named slot as nothing, and shows it once it has text", () => {
    const empty: SlotContent = { header: ["", element("idg-badge", {}, "Hot")] };
    const { target, previews } = drawAll([state({}, empty)]);
    expect(target.innerHTML).toBe(
      '<idg-sample><span slot="header" hidden=""></span><idg-badge slot="header">Hot</idg-badge></idg-sample>',
    );
    const first = previews[0];
    if (first === undefined) throw new Error("Nothing was drawn.");
    drawPreview(
      target,
      ENTRY,
      state({}, { header: ["New", element("idg-badge", {}, "Hot")] }),
      first,
      () => undefined,
      CATALOGUE,
    );
    expect(target.innerHTML).toBe(
      '<idg-sample><span slot="header">New</span><idg-badge slot="header">Hot</idg-badge></idg-sample>',
    );
  });

  it("puts a slot drawn again before the next slot's nodes still in the element, when the element took one out", () => {
    const target = root();
    const first = drawPreview(
      target,
      ENTRY,
      state({}, { "": ["Body"], footer: [element("idg-button", {}, "Go")], header: ["Top"] }),
      undefined,
      () => undefined,
      CATALOGUE,
    );
    // An element may move what it was given; here it takes the footer's button out of itself.
    first.element.querySelector("idg-button")?.remove();
    drawPreview(
      target,
      ENTRY,
      state(
        {},
        {
          "": ["Body", element("em", {}, "more")],
          footer: [element("idg-button", {}, "Go")],
          header: ["Top"],
        },
      ),
      first,
      () => undefined,
      CATALOGUE,
    );
    expect(first.element.innerHTML).toBe('Body<em>more</em><span slot="header">Top</span>');
  });

  it("draws everything anew for a new element, whatever was drawn before", () => {
    const target = root();
    const first = drawPreview(
      target,
      ENTRY,
      state({}, card),
      undefined,
      () => undefined,
      CATALOGUE,
    );
    const second = drawPreview(
      target,
      ENTRY,
      state({}, card),
      undefined,
      () => undefined,
      CATALOGUE,
    );
    expect(second.element).not.toBe(first.element);
    expect(target.innerHTML).toBe(drawAll([state({}, card)]).target.innerHTML);
  });
});
