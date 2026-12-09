import { describe, expect, it } from "vitest";
import { applyBlockEdit, blockOf, blockShape, newBlock, nodesToFill } from "./slot-blocks.ts";
import { TEXT, type SlotNode } from "./slot-content.ts";

const element = (tag: string, props: Record<string, string> = {}, ...children: SlotNode[]) =>
  ({ tag, props, children }) as SlotNode;

describe("a block as the editor shows it", () => {
  it.each([
    ["text", "Hi", { kind: "text", text: "Hi" }],
    [
      "an element with text",
      element("strong", {}, "Hi"),
      { kind: "element", tag: "strong", text: "Hi" },
    ],
    ["an empty element", element("idg-badge"), { kind: "element", tag: "idg-badge", text: "" }],
    [
      "an element that takes no children",
      element("idg-icon", { name: "star" }),
      { kind: "element", tag: "idg-icon", text: undefined },
    ],
    [
      "a list, its items one on each line",
      element("ul", {}, element("li", {}, "One"), element("li"), element("li", {}, "Three")),
      { kind: "list", tag: "ul", text: "One\n\nThree" },
    ],
    [
      "an element holding more than text",
      element("p", {}, "A ", element("strong", {}, "b")),
      { kind: "nested", tag: "p" },
    ],
    [
      "a list whose item holds more than text",
      element("ol", {}, element("li", {}, element("em", {}, "x"))),
      { kind: "nested", tag: "ol" },
    ],
    [
      "two text nodes in one element",
      element("span", {}, "a", "b"),
      { kind: "nested", tag: "span" },
    ],
  ])("shows %s", (_, node, view) => {
    expect(blockOf(node)).toEqual(view);
  });

  it("adds empty text, or an element with nothing in it", () => {
    expect(newBlock(TEXT)).toBe("");
    expect(newBlock("idg-badge")).toEqual(element("idg-badge"));
  });
});

describe("an edit of a slot's blocks", () => {
  const nodes: SlotNode[] = [
    "One",
    element("strong", {}, "Two"),
    element("idg-badge", { variant: "neutral" }),
  ];

  it("adds a block at the end", () => {
    expect(applyBlockEdit(nodes, { op: "add", node: "Four" })).toEqual([...nodes, "Four"]);
  });

  it("sets a block's text: text itself, an element's one text node, a list's items by line", () => {
    expect(applyBlockEdit(nodes, { op: "text", index: 0, text: "Uno", drawn: "text" })?.[0]).toBe(
      "Uno",
    );
    expect(
      applyBlockEdit(nodes, { op: "text", index: 1, text: "Dos", drawn: "element strong" })?.[1],
    ).toEqual(element("strong", {}, "Dos"));
    expect(
      applyBlockEdit(nodes, { op: "text", index: 1, text: "", drawn: "element strong" })?.[1],
    ).toEqual(element("strong"));
    const list = [element("ol")];
    const listed = applyBlockEdit(list, { op: "text", index: 0, text: "a\n\nc", drawn: "list ol" });
    expect(listed).toEqual([
      element("ol", {}, element("li", {}, "a"), element("li"), element("li", {}, "c")),
    ]);
    expect(blockOf(listed?.[0] ?? "")).toEqual({ kind: "list", tag: "ol", text: "a\n\nc" });
    expect(applyBlockEdit(list, { op: "text", index: 0, text: "", drawn: "list ol" })).toEqual([
      element("ol"),
    ]);
  });

  it("sets and unsets a block's property, in a record without a prototype", () => {
    const set = applyBlockEdit(nodes, {
      op: "prop",
      index: 2,
      name: "variant",
      value: "success",
      drawn: "element idg-badge",
    });
    expect(set?.[2]).toEqual(element("idg-badge", { variant: "success" }));
    const props = (set?.[2] as { props: object } | undefined)?.props;
    expect(Object.getPrototypeOf(props)).toBeNull();
    const unset = applyBlockEdit(set ?? [], {
      op: "prop",
      index: 2,
      name: "variant",
      value: undefined,
      drawn: "element idg-badge",
    })?.[2];
    expect(unset).toEqual(element("idg-badge"));
    expect(Object.keys((unset as { props: object } | undefined)?.props ?? { x: 1 })).toEqual([]);
  });

  it("moves a block up or down, and removes one", () => {
    expect(
      applyBlockEdit(nodes, { op: "move", index: 1, by: -1, drawn: "element strong" }),
    ).toEqual([nodes[1], nodes[0], nodes[2]]);
    expect(applyBlockEdit(nodes, { op: "move", index: 1, by: 1, drawn: "element strong" })).toEqual(
      [nodes[0], nodes[2], nodes[1]],
    );
    expect(applyBlockEdit(nodes, { op: "remove", index: 1, drawn: "element strong" })).toEqual([
      nodes[0],
      nodes[2],
    ]);
  });

  it("is none for a block that is not there, or a move past either end, and changes nothing given", () => {
    const before = structuredClone(nodes);
    expect(
      applyBlockEdit(nodes, { op: "text", index: 3, text: "x", drawn: "text" }),
    ).toBeUndefined();
    expect(applyBlockEdit(nodes, { op: "remove", index: -1, drawn: "text" })).toBeUndefined();
    expect(applyBlockEdit(nodes, { op: "move", index: 0, by: -1, drawn: "text" })).toBeUndefined();
    expect(
      applyBlockEdit(nodes, { op: "move", index: 2, by: 1, drawn: "element idg-badge" }),
    ).toBeUndefined();
    applyBlockEdit(nodes, { op: "remove", index: 0, drawn: "text" });
    expect(nodes).toEqual(before);
  });
});

describe("an edit from a control drawn for a block that is no longer the one there", () => {
  // The same place may hold another block once an address of the same component opens: an edit
  // reaches it only when it is the same kind of block, of the same tag, as the control showed.
  it("names a block by what its controls show: text, an element's tag, a list's, or more than text", () => {
    expect(blockShape("Hi")).toBe("text");
    expect(blockShape(element("strong", {}, "Hi"))).toBe("element strong");
    expect(blockShape(element("idg-icon", { name: "star" }))).toBe("element idg-icon");
    expect(blockShape(element("ul", {}, element("li", {}, "a")))).toBe("list ul");
    expect(blockShape(element("p", {}, "x", element("strong", {}, "y")))).toBe("nested p");
  });

  it("is none where the block there is of another kind or tag than the control was drawn for", () => {
    const br = [element("br")];
    const nested = [element("p", {}, "x", element("strong", {}, "y"))];
    expect(applyBlockEdit(br, { op: "text", index: 0, text: "a2", drawn: "text" })).toBeUndefined();
    expect(
      applyBlockEdit(nested, { op: "text", index: 0, text: "a2", drawn: "text" }),
    ).toBeUndefined();
    expect(
      applyBlockEdit(nested, { op: "text", index: 0, text: "a2", drawn: "element p" }),
    ).toBeUndefined();
    const button = [element("idg-button", {}, "go")];
    const prop = { op: "prop", index: 0, name: "href", value: "/x/" } as const;
    expect(applyBlockEdit(button, { ...prop, drawn: "element idg-link" })).toBeUndefined();
    expect(applyBlockEdit(br, { op: "remove", index: 0, drawn: "text" })).toBeUndefined();
    expect(applyBlockEdit(["a", "b"], { op: "move", index: 0, by: 1, drawn: "list ul" })).toBe(
      undefined,
    );
  });

  it("reaches a block of the same kind and tag, as the one drawn for it", () => {
    expect(applyBlockEdit(["b"], { op: "text", index: 0, text: "b2", drawn: "text" })).toEqual([
      "b2",
    ]);
    expect(
      applyBlockEdit([element("strong", {}, "z")], {
        op: "text",
        index: 0,
        text: "y",
        drawn: "element strong",
      }),
    ).toEqual([element("strong", {}, "y")]);
  });

  it("never gives text to a block that shows none, whatever it names", () => {
    const br = [element("br")];
    expect(blockShape(element("br"))).toBe("element br");
    expect(
      applyBlockEdit(br, { op: "text", index: 0, text: "x", drawn: "element br" }),
    ).toBeUndefined();
    const nested = [element("p", {}, "x", element("strong", {}, "y"))];
    expect(
      applyBlockEdit(nested, { op: "text", index: 0, text: "x", drawn: "nested p" }),
    ).toBeUndefined();
  });
});

describe("the room a new block needs", () => {
  it("is the nodes it takes once it holds text: itself, its text, and a list's first item", () => {
    expect(nodesToFill(TEXT)).toBe(1);
    expect(nodesToFill("strong")).toBe(2);
    expect(nodesToFill("idg-link")).toBe(2);
    expect(nodesToFill("idg-accordion-item")).toBe(2);
    expect(nodesToFill("ul")).toBe(3);
    expect(nodesToFill("br")).toBe(1);
    expect(nodesToFill("idg-icon")).toBe(1);
  });
});
