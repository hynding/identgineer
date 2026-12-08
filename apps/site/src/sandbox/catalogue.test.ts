import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SAMPLE_PICTURES,
  SANDBOX_LIMITS,
  fitsControl,
  isAcceptedUrl,
  readCatalogue,
  type Catalogue,
} from "./catalogue.ts";

const CATALOGUE: Catalogue = {
  components: [
    {
      tag: "idg-sample",
      summary: "A sample.",
      group: "Controls",
      props: [
        {
          name: "variant",
          attribute: "variant",
          description: "How it looks.",
          control: {
            kind: "choice",
            options: ["primary", "ghost", 2],
            optional: true,
            default: "primary",
          },
        },
        {
          name: "href",
          attribute: "href",
          description: "",
          control: { kind: "text", url: "link" },
        },
        {
          name: "rows",
          attribute: "rows",
          description: "",
          control: { kind: "number", default: 3 },
        },
        {
          name: "open",
          attribute: "open",
          description: "",
          control: { kind: "boolean", default: false },
        },
      ],
      uncontrolled: [{ name: "client", reason: "A script sets it." }],
      events: [{ name: "idgPick", detail: "PickDetail" }],
      defaultSlot: true,
      namedSlots: ["start"],
      start: { props: { variant: "ghost" }, slot: "Save" },
    },
  ],
};

/** The catalogue with one change made to its JSON value, for each way a page could be handed a bad one. */
function changed(change: (value: Record<string, unknown>) => void): string {
  const value = JSON.parse(JSON.stringify(CATALOGUE)) as Record<string, unknown>;
  change(value);
  return JSON.stringify(value);
}

type Json = Record<string, unknown>;
const entry = (value: Json): Json => (value.components as [Json])[0];
const firstProp = (value: Json): Json => (entry(value).props as [Json])[0];

describe("reading the catalogue a page was given", () => {
  it("reads a valid one as it was written", () => {
    expect(readCatalogue(JSON.stringify(CATALOGUE))).toEqual(CATALOGUE);
  });

  it("reads an entry's accessibility notes, and refuses one that is not four texts", () => {
    const notes = { role: "A button.", keyboard: "Enter.", name: "Its text.", author: "Text." };
    const withNotes = JSON.stringify({
      components: [{ ...CATALOGUE.components[0], accessibility: notes }],
    });
    expect(readCatalogue(withNotes)?.components[0]?.accessibility).toEqual(notes);
    for (const bad of [
      null,
      "text",
      { ...notes, role: 3 },
      { role: "x", keyboard: "y", name: "z" },
      { ...notes, author: "x".repeat(2_001) },
    ]) {
      expect(
        readCatalogue(
          JSON.stringify({ components: [{ ...CATALOGUE.components[0], accessibility: bad }] }),
        ),
      ).toBeUndefined();
    }
  });

  it("reads an attribute of 64 characters, the longest it takes", () => {
    const attribute = `a${"-b".repeat(31)}c`;
    expect(attribute).toHaveLength(64);
    const read = readCatalogue(changed((value) => (firstProp(value).attribute = attribute)));
    expect(read?.components[0]?.props[0]?.attribute).toBe(attribute);
  });

  it.each([
    ["text that is not JSON", "{"],
    ["a list", "[]"],
    ["no components", changed((value) => (value.components = []))],
    ["a tag that is not an idg- name", changed((value) => (entry(value).tag = "script"))],
    ["a tag twice", changed((value) => (value.components = [entry(value), entry(value)]))],
    [
      "an unknown kind of control",
      changed((value) => (firstProp(value).control = { kind: "html" })),
    ],
    [
      "a choice without options",
      changed(
        (value) => (firstProp(value).control = { kind: "choice", options: [], optional: true }),
      ),
    ],
    [
      "an option that is an object",
      changed(
        (value) => (firstProp(value).control = { kind: "choice", options: [{}], optional: true }),
      ),
    ],
    [
      "a default outside the choice",
      changed((value) => ((firstProp(value).control as Record<string, unknown>).default = "loud")),
    ],
    [
      "a property name that is not an identifier",
      changed((value) => (firstProp(value).name = "__proto__")),
    ],
    [
      "a property named twice",
      changed((value) => (entry(value).uncontrolled = [{ name: "variant", reason: "x" }])),
    ],
    [
      "a start value the control refuses",
      changed((value) => (entry(value).start = { props: { rows: "3" }, slot: "" })),
    ],
    [
      "a start value for a property it has not",
      changed((value) => (entry(value).start = { props: { onclick: "x" }, slot: "" })),
    ],
    [
      "a start text over the bound",
      changed(
        (value) => (entry(value).start = { props: {}, slot: "x".repeat(SANDBOX_LIMITS.slot + 1) }),
      ),
    ],
    [
      "an event handler as the attribute",
      changed((value) => (firstProp(value).attribute = "onclick")),
    ],
    [
      "more properties than the bound",
      changed((value) => {
        entry(value).props = Array.from({ length: SANDBOX_LIMITS.props + 1 }, (_, index) => ({
          name: `p${String(index)}`,
          attribute: `p${String(index)}`,
          description: "",
          control: { kind: "boolean" },
        }));
        entry(value).start = { props: {}, slot: "" };
      }),
    ],
    ["style as the attribute", changed((value) => (firstProp(value).attribute = "style"))],
    [
      "an attribute longer than 64 characters",
      changed((value) => (firstProp(value).attribute = `a${"-b".repeat(32)}`)),
    ],
    ["no attribute", changed((value) => delete firstProp(value).attribute)],
    [
      "an event name with markup",
      changed((value) => (entry(value).events = [{ name: "<b>", detail: "" }])),
    ],
    ["a slot name with markup", changed((value) => (entry(value).namedSlots = ["<b>"]))],
    [
      "a URL default with a script scheme",
      changed(
        (value) =>
          (firstProp(value).control = {
            kind: "text",
            url: "link",
            default: "javascript:alert(1)",
          }),
      ),
    ],
  ])("refuses %s", (_, json) => {
    expect(readCatalogue(json)).toBeUndefined();
  });

  it("reads a choice of the sample pictures, and refuses one of any other pictures", () => {
    const pictures = {
      kind: "choice",
      options: [...SAMPLE_PICTURES],
      optional: true,
      pictures: true,
    };
    const withControl = (control: Record<string, unknown>) =>
      readCatalogue(
        changed((value) => {
          firstProp(value).control = control;
          entry(value).start = { props: {}, slot: "" };
        }),
      );
    expect(withControl(pictures)?.components[0]?.props[0]?.control).toEqual(pictures);
    for (const options of [
      ["/assets/favicon.svg"],
      [...SAMPLE_PICTURES, "https://example.com/a.png"],
      [...SAMPLE_PICTURES].reverse(),
      SAMPLE_PICTURES.slice(1),
    ]) {
      expect(withControl({ ...pictures, options })).toBeUndefined();
    }
    expect(withControl({ ...pictures, pictures: 1 })).toBeUndefined();
  });

  it("keeps a start state's properties out of the object prototype", () => {
    const read = readCatalogue(JSON.stringify(CATALOGUE));
    expect(Object.getPrototypeOf(read?.components[0]?.start.props)).toBeNull();
  });
});

describe("the values a control takes", () => {
  it.each([
    [{ kind: "text" } as const, "anything at all <b>", true],
    [{ kind: "text" } as const, "x".repeat(SANDBOX_LIMITS.text + 1), false],
    [{ kind: "text" } as const, 3, false],
    [{ kind: "number" } as const, 3.5, true],
    [{ kind: "number" } as const, Number.NaN, false],
    [{ kind: "number" } as const, Number.POSITIVE_INFINITY, false],
    [{ kind: "number" } as const, SANDBOX_LIMITS.number * 10, false],
    [{ kind: "number" } as const, "3", false],
    [{ kind: "boolean" } as const, false, true],
    [{ kind: "boolean" } as const, "true", false],
    [{ kind: "choice", options: ["a", 2], optional: false } as const, 2, true],
    [{ kind: "choice", options: ["a", 2], optional: false } as const, "2", false],
    [{ kind: "choice", options: ["a"], optional: false } as const, "toString", false],
  ])("%j takes %j: %s", (control, value, expected) => {
    expect(fitsControl(control, value)).toBe(expected);
  });
});

describe("the addresses a URL property takes", () => {
  it.each([
    "https://example.com/a?b#c",
    "http://example.com",
    "HTTPS://EXAMPLE.COM",
    "/components/",
    "relative/page",
    "?page=2",
    "#section",
    "",
  ])("takes %j", (url) => {
    expect(isAcceptedUrl(url)).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "\u0000javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:x",
    "blob:https://example.com/x",
    "mailto:a@example.com",
    "//evil.example/",
    "\\\\evil.example/",
    "/\\evil.example/",
    "\\/evil.example/",
  ])("refuses %j", (url) => {
    expect(isAcceptedUrl(url)).toBe(false);
  });
});

describe("the sample pictures", () => {
  it("are SVG files the site ships in its sandbox folder, each under its own name", () => {
    expect(new Set(SAMPLE_PICTURES).size).toBe(SAMPLE_PICTURES.length);
    for (const path of SAMPLE_PICTURES) {
      expect(path).toMatch(/^\/assets\/sandbox\/[a-z-]+\.svg$/);
      const file = new URL(`./pictures/${path.slice("/assets/sandbox/".length)}`, import.meta.url);
      expect(readFileSync(file, "utf8")).toMatch(
        /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>.*<\/svg>\n$/s,
      );
    }
  });
});
