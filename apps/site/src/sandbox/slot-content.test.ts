import { describe, expect, it } from "vitest";
import { SAMPLE_PICTURES, type Catalogue, type CatalogueEntry } from "./catalogue.ts";
import {
  CONTENT_LIMITS,
  ELEMENTS,
  SLOT_CONTENT,
  TEXT,
  checkSlots,
  contentSize,
  readCompactNodes,
  sameNodes,
  sameShape,
  writeCompactNodes,
  type SlotContent,
  type SlotNode,
} from "./slot-content.ts";
import { ACCORDION, BADGE, BUTTON, CARD, CATALOGUE } from "./test-catalogue.ts";

const element = (
  tag: string,
  props: Record<string, unknown> = {},
  ...children: unknown[]
): Record<string, unknown> => ({ tag, props, children });

/** Text of a length, past the characters' bound however it is split. */
const text = (length: number) => "x".repeat(length);

describe("the content a slot takes", () => {
  it("takes text, inline elements, paragraphs, lists and the components a body holds, and returns them anew", () => {
    const input = {
      "": [
        "Plain <b>text</b>",
        element("strong", {}, "Bold ", element("em", {}, "and leaning")),
        element("br"),
        element("p", {}, "A paragraph with ", element("idg-link", { href: "/a/" }, "a link")),
        element("ul", {}, element("li", {}, "One"), element("li", {}, "Two")),
        element("ol", {}, element("li", {})),
        element("idg-badge", { variant: "success" }, "New"),
        element("idg-button", { variant: "ghost", disabled: true, size: 2 }, "Go"),
        element("idg-icon", { name: "star", label: "Star" }),
      ],
      footer: [element("idg-link", { href: "https://example.com/" }, "Out")],
    };
    const checked = checkSlots(input, CARD, CATALOGUE);
    expect(checked).toEqual(input);
    expect(checked).not.toBe(input);
    expect(checked?.[""]?.[0]).toBe("Plain <b>text</b>");
  });

  it("puts the slots in the catalogue's order, in a record without a prototype", () => {
    const checked = checkSlots(
      { header: ["Eyebrow"], footer: [element("idg-button", {}, "Go")], "": ["Body"] },
      CARD,
      CATALOGUE,
    );
    expect(Object.keys(checked ?? {})).toEqual(["", "footer", "header"]);
    expect(Object.getPrototypeOf(checked)).toBeNull();
  });

  it("takes no content at all", () => {
    expect(checkSlots({}, CARD, CATALOGUE)).toEqual({});
  });

  it("takes a sample picture in a component that loads one, and no other address", () => {
    const avatars: CatalogueEntry = {
      ...ACCORDION,
      slots: [{ name: "", description: "", content: "avatars" }],
    };
    for (const picture of SAMPLE_PICTURES) {
      expect(
        checkSlots({ "": [element("idg-avatar", { src: picture })] }, avatars, CATALOGUE),
      ).toBeDefined();
    }
    for (const src of [
      "https://example.com/a.png",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "/assets/sandbox/../favicon.svg",
    ]) {
      expect(checkSlots({ "": [element("idg-avatar", { src })] }, avatars, CATALOGUE)).toBe(
        undefined,
      );
    }
  });

  it.each([
    ["not an object", "<b>x</b>"],
    ["a list", [["x"]]],
    ["null", null],
    ["an unknown slot", { nope: ["x"] }],
    ["a slot without an editor", { media: ["x"] }],
    ["a slot of another component", { start: [element("idg-icon")] }],
    ["an empty slot", { "": [] }],
    ["a slot that is not a list", { "": "x" }],
    ["a node that is a number", { "": [1] }],
    ["a node that is null", { "": [null] }],
    ["a node that is a list", { "": [["strong", "x"]] }],
    ["a hole in a list", { "": new Array<unknown>(1) }],
    ["an unknown tag", { "": [element("blink", {}, "x")] }],
    ["a script", { "": [element("script", {}, "alert(1)")] }],
    ["a style element", { "": [element("style", {}, "* { display: none }")] }],
    ["an iframe", { "": [element("iframe")] }],
    ["an image", { "": [element("img")] }],
    ["an svg", { "": [element("svg")] }],
    ["a template", { "": [element("template")] }],
    ["a tag in capitals", { "": [element("STRONG", {}, "x")] }],
    ["text named as a tag", { "": [element(TEXT, {}, "x")] }],
    ["a tag that is not text", { "": [element(["strong"] as unknown as string)] }],
    ["a component not in the catalogue", { "": [element("idg-sparkline")] }],
    ["an element the slot does not take", { footer: [element("idg-badge", {}, "x")] }],
    ["text where the slot takes none", { footer: ["x"] }],
    ["a list item outside a list", { "": [element("li", {}, "x")] }],
    ["a paragraph inside a paragraph", { "": [element("p", {}, element("p"))] }],
    [
      "an accordion item inside an accordion item",
      { "": [element("idg-accordion-item", {}, element("idg-accordion-item", {}, "x"))] },
    ],
    ["children of a line break", { "": [element("br", {}, "x")] }],
    ["children of an icon", { "": [element("idg-icon", {}, "x")] }],
    ["text in a list", { "": [element("ul", {}, "x")] }],
    ["an element without its children", { "": [{ tag: "strong", props: {} }] }],
    ["an element without its properties", { "": [{ tag: "strong", children: [] }] }],
    ["an element with a key of more", { "": [{ ...element("strong"), html: "<b>" }] }],
    ["children that are not a list", { "": [{ tag: "strong", props: {}, children: "x" }] }],
    ["properties that are a list", { "": [{ tag: "idg-badge", props: [], children: [] }] }],
    ["properties that are null", { "": [{ tag: "idg-badge", props: null, children: [] }] }],
    ["a property of a component it has not", { "": [element("idg-badge", { open: true })] }],
    ["a value its control refuses", { "": [element("idg-badge", { variant: "loud" })] }],
    ["a value that is an object", { "": [element("idg-badge", { variant: { a: 1 } })] }],
    ["a script address", { "": [element("idg-link", { href: "javascript:alert(1)" })] }],
    ["a data address", { "": [element("idg-link", { href: "data:text/html,<script>" })] }],
    ["a protocol-relative address", { "": [element("idg-link", { href: "//evil.example/" })] }],
    [
      "a prototype key as a property",
      {
        "": [element("idg-badge", JSON.parse('{"__proto__":{"x":1}}') as Record<string, unknown>)],
      },
    ],
    ["a prototype key as a slot", JSON.parse('{"__proto__":["x"]}') as unknown],
  ])("refuses %s", (_, input) => {
    expect(checkSlots(input, CARD, CATALOGUE)).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it.each(["slot", "style", "is", "id", "class", "srcdoc", "onclick", "onerror", "href", "src"])(
    "gives an element that is not a component no attribute at all: %s",
    (name) => {
      for (const tag of ["strong", "em", "code", "span", "p", "ul", "br"]) {
        expect(checkSlots({ "": [element(tag, { [name]: "x" })] }, CARD, CATALOGUE)).toBe(
          undefined,
        );
      }
    },
  );

  it("refuses a component of the allowlist that the catalogue has not", () => {
    const without: Catalogue = {
      components: CATALOGUE.components.filter((entry) => entry.tag !== BADGE.tag),
    };
    expect(checkSlots({ "": [element("idg-badge", {}, "New")] }, CARD, without)).toBeUndefined();
  });

  it("gives an element that is not a component no properties, even where a catalogue has an entry by its name", () => {
    const strong: Catalogue = {
      components: [...CATALOGUE.components, { ...BADGE, tag: "strong" }],
    };
    expect(
      checkSlots({ "": [element("strong", { variant: "success" }, "x")] }, CARD, strong),
    ).toBeUndefined();
  });

  it.each(["slot", "style", "is", "id", "class", "srcdoc", "onclick", "onmouseover"])(
    "gives a component no %s attribute even where a catalogue lists a control for it",
    (attribute) => {
      const hostile: Catalogue = {
        components: CATALOGUE.components.map((entry) =>
          entry.tag === BADGE.tag
            ? {
                ...entry,
                props: [
                  ...entry.props,
                  { name: "sneaky", attribute, description: "", control: { kind: "text" } },
                ],
              }
            : entry,
        ),
      };
      expect(
        checkSlots({ "": [element("idg-badge", { sneaky: "x" }, "New")] }, CARD, hostile),
      ).toBeUndefined();
      expect(checkSlots({ "": [element("idg-badge", {}, "New")] }, CARD, hostile)).toBeDefined();
    },
  );

  describe("its bounds", () => {
    /** Elements inside one another, as deep as a number of levels, the innermost holding text. */
    const nested = (levels: number): unknown => {
      let node: unknown = "deep";
      for (let level = 0; level < levels; level += 1) node = element("strong", {}, node);
      return node;
    };

    it("takes elements as deep as its bound, and refuses one level more", () => {
      expect(checkSlots({ "": [nested(CONTENT_LIMITS.depth)] }, CARD, CATALOGUE)).toBeDefined();
      expect(
        checkSlots({ "": [nested(CONTENT_LIMITS.depth + 1)] }, CARD, CATALOGUE),
      ).toBeUndefined();
      expect(checkSlots({ "": [nested(10_000)] }, CARD, CATALOGUE)).toBeUndefined();
    });

    it("takes as many nodes as its bound, in all the slots together, and refuses one more", () => {
      const half = CONTENT_LIMITS.nodes / 2;
      const words = (count: number) => Array.from({ length: count }, () => "a");
      expect(checkSlots({ "": words(half), header: words(half) }, CARD, CATALOGUE)).toBeDefined();
      expect(
        checkSlots({ "": words(half), header: words(half + 1) }, CARD, CATALOGUE),
      ).toBeUndefined();
      expect(
        checkSlots({ "": [element("p", {}, ...words(CONTENT_LIMITS.nodes))] }, CARD, CATALOGUE),
      ).toBeUndefined();
      expect(checkSlots({ "": words(1_000_000) }, CARD, CATALOGUE)).toBeUndefined();
    });

    it("counts the nodes inside an element with the ones after it", () => {
      const inside = (count: number) =>
        element("p", {}, ...Array.from({ length: count }, () => "a"));
      const last = CONTENT_LIMITS.nodes - 3;
      expect(checkSlots({ "": [inside(last), "a", "a"] }, CARD, CATALOGUE)).toBeDefined();
      expect(checkSlots({ "": [inside(last + 1), "a", "a"] }, CARD, CATALOGUE)).toBeUndefined();
    });

    it("takes a text node as long as its bound, and refuses one character more", () => {
      expect(checkSlots({ "": [text(CONTENT_LIMITS.text)] }, CARD, CATALOGUE)).toBeDefined();
      expect(checkSlots({ "": [text(CONTENT_LIMITS.text + 1)] }, CARD, CATALOGUE)).toBeUndefined();
      expect(checkSlots({ "": [text(10_000_000)] }, CARD, CATALOGUE)).toBeUndefined();
    });

    it("takes as many characters of text and properties as its bound, together, and refuses one more", () => {
      const per = CONTENT_LIMITS.text;
      const rest = CONTENT_LIMITS.characters - per - "/a/".length;
      const full = {
        "": [text(per), element("idg-link", { href: "/a/" }, text(rest))],
      };
      expect(contentSize(full as SlotContent).characters).toBe(CONTENT_LIMITS.characters);
      expect(checkSlots(full, CARD, CATALOGUE)).toBeDefined();
      expect(
        checkSlots(
          { "": [text(per), element("idg-link", { href: "/ab/" }, text(rest))] },
          CARD,
          CATALOGUE,
        ),
      ).toBeUndefined();
      expect(
        checkSlots({ "": [text(per)], header: [text(rest + 4)] }, CARD, CATALOGUE),
      ).toBeUndefined();
    });

    it("counts a property's value against the characters' bound even with nothing after it", () => {
      const before = CONTENT_LIMITS.characters - CONTENT_LIMITS.text - "success".length;
      const badge = element("idg-badge", { variant: "success" });
      expect(
        checkSlots({ "": [text(CONTENT_LIMITS.text), text(before), badge] }, CARD, CATALOGUE),
      ).toBeDefined();
      expect(
        checkSlots({ "": [text(CONTENT_LIMITS.text), text(before + 1), badge] }, CARD, CATALOGUE),
      ).toBeUndefined();
    });
  });
});

describe("the allowlist", () => {
  it("names, in each kind of content and each element's children, only elements it describes", () => {
    for (const takes of [...Object.values(SLOT_CONTENT), ...Object.values(ELEMENTS)]) {
      for (const tag of takes) expect(tag === TEXT || tag in ELEMENTS, tag).toBe(true);
    }
  });

  it("is the inline elements, paragraphs, lists and a few of the library's components", () => {
    expect(Object.keys(ELEMENTS).sort()).toEqual([
      "br",
      "code",
      "em",
      "idg-accordion-item",
      "idg-avatar",
      "idg-badge",
      "idg-breadcrumb-item",
      "idg-button",
      "idg-icon",
      "idg-link",
      "idg-menu-item",
      "idg-radio",
      "li",
      "ol",
      "p",
      "span",
      "strong",
      "ul",
    ]);
  });
});

describe("the size of slots' content", () => {
  it("counts every node, and the characters of text and property values", () => {
    expect(
      contentSize({
        "": ["abc", { tag: "idg-badge", props: { variant: "success" }, children: ["de"] }],
        footer: [{ tag: "br", props: {}, children: [] }],
      }),
    ).toEqual({ nodes: 4, characters: 12, within: true });
  });

  it("is within the bounds up to each of them, and not one past any", () => {
    const words = (count: number) => Array.from({ length: count }, () => "a");
    const nested = (levels: number): SlotNode => {
      let node: SlotNode = "deep";
      for (let level = 0; level < levels; level += 1) {
        node = { tag: "strong", props: {}, children: [node] };
      }
      return node;
    };
    const limits = CONTENT_LIMITS;
    const cases: [SlotContent, SlotContent][] = [
      [{ "": words(limits.nodes) }, { "": words(limits.nodes + 1) }],
      [{ "": [text(limits.text)] }, { "": [text(limits.text + 1)] }],
      [
        { "": [text(limits.text), text(limits.characters - limits.text - 1), "a"] },
        { "": [text(limits.text), text(limits.characters - limits.text - 1), "ab"] },
      ],
      [{ "": [nested(limits.depth)] }, { "": [nested(limits.depth + 1)] }],
    ];
    const over = ["nodes", "text", "characters", "depth"];
    cases.forEach(([at, past], index) => {
      expect(contentSize(at)).toMatchObject({ within: true, over: undefined });
      expect(contentSize(past)).toMatchObject({ within: false, over: over[index] });
    });
  });

  it("are 4 elements deep, 64 nodes, 1000 characters in a text and 2000 in all", () => {
    expect(CONTENT_LIMITS).toEqual({ depth: 4, nodes: 64, text: 1_000, characters: 2_000 });
    const nested = (levels: number): SlotNode => {
      let node: SlotNode = "deep";
      for (let level = 0; level < levels; level += 1) {
        node = { tag: "strong", props: {}, children: [node] };
      }
      return node;
    };
    const take = (slots: SlotContent) => checkSlots(slots, CARD, CATALOGUE) !== undefined;
    expect([take({ "": [nested(4)] }), take({ "": [nested(5)] })]).toEqual([true, false]);
    expect([take({ "": [text(1_000)] }), take({ "": [text(1_001)] })]).toEqual([true, false]);
    expect([
      take({ "": [text(1_000), text(1_000)] }),
      take({ "": [text(1_000), text(1_000), "a"] }),
    ]).toEqual([true, false]);
    const words = (count: number) => Array.from({ length: count }, () => "a");
    expect([take({ "": words(64) }), take({ "": words(65) })]).toEqual([true, false]);
  });
});

describe("the compact form of a slot's nodes", () => {
  const nodes: SlotNode[] = [
    "Hi & <b>",
    { tag: "strong", props: {}, children: ["bold"] },
    {
      tag: "idg-badge",
      props: { variant: "success" },
      children: ["New", { tag: "br", props: {}, children: [] }],
    },
  ];

  it("writes text as itself and an element as its tag, its properties if any, and its children", () => {
    expect(writeCompactNodes(nodes)).toBe(
      '["Hi & <b>",["strong","bold"],["idg-badge",{"variant":"success"},"New",["br"]]]',
    );
  });

  it("reads back what it wrote", () => {
    expect(readCompactNodes(writeCompactNodes(nodes))).toEqual(nodes);
    expect(checkSlots({ "": readCompactNodes(writeCompactNodes(nodes)) }, CARD, CATALOGUE)).toEqual(
      { "": nodes },
    );
  });

  it.each([
    ["text that is not JSON", '["x"'],
    ["an object", '{"tag":"strong"}'],
    ["a number", "1"],
    ["an element without a tag", "[[]]"],
    ["a tag that is not text", "[[1]]"],
    ["nesting past the bound", `${"[".repeat(5_000)}${"]".repeat(5_000)}`],
    ["a list past the bound", JSON.stringify(Array.from({ length: 1_000 }, () => "a"))],
  ])("refuses %s", (_, written) => {
    const read = readCompactNodes(written);
    expect(checkSlots({ "": read }, CARD, CATALOGUE)).toBeUndefined();
  });

  it("refuses a list past the bound before walking it", () => {
    const many = Array.from({ length: CONTENT_LIMITS.nodes + 1 }, () => "a");
    expect(readCompactNodes(JSON.stringify(many))).toBeUndefined();
    expect(readCompactNodes(JSON.stringify([["p", ...many]]))).toEqual([undefined]);
  });

  it("stops at the depth's bound, so elements nested far past it are not walked", () => {
    const levels = 100_000;
    const written = `${'["strong",'.repeat(levels)}"x"${"]".repeat(levels)}`;
    const read = readCompactNodes(`[${written}]`);
    expect(checkSlots({ "": read }, CARD, CATALOGUE)).toBeUndefined();
  });
});

describe("comparing trees", () => {
  const before: SlotNode[] = ["One", { tag: "strong", props: {}, children: ["Two"] }];

  it("finds the same shape where only text differs, and the same nodes only where nothing does", () => {
    const after: SlotNode[] = ["Uno", { tag: "strong", props: {}, children: ["Dos"] }];
    expect(sameShape(before, after)).toBe(true);
    expect(sameNodes(before, after)).toBe(false);
    expect(sameNodes(before, structuredClone(before))).toBe(true);
  });

  it.each([
    ["a node more", [...before, "Three"]],
    ["a node less", before.slice(1)],
    ["another tag", ["One", { tag: "em", props: {}, children: ["Two"] }]],
    ["text in place of an element", ["One", "Two"]],
    ["a property more", ["One", { tag: "strong", props: { a: 1 }, children: ["Two"] }]],
    ["a child more", ["One", { tag: "strong", props: {}, children: ["Two", "Three"] }]],
  ])("finds another shape for %s", (_, after) => {
    expect(sameShape(before, after)).toBe(false);
  });

  it("finds another shape for a property's other value", () => {
    const badge = (variant: string): SlotNode[] => [
      { tag: "idg-badge", props: { variant }, children: [] },
    ];
    expect(sameShape(badge("neutral"), badge("success"))).toBe(false);
  });
});

describe("the button's slots", () => {
  it("take a label in the default slot and an icon alone at either end", () => {
    expect(
      checkSlots(
        {
          "": ["Save"],
          start: [element("idg-icon", { name: "check" })],
          end: [element("idg-icon")],
        },
        BUTTON,
        CATALOGUE,
      ),
    ).toBeDefined();
    expect(checkSlots({ start: ["x"] }, BUTTON, CATALOGUE)).toBeUndefined();
    expect(checkSlots({ "": [element("p", {}, "x")] }, BUTTON, CATALOGUE)).toBeUndefined();
  });
});
