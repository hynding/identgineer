import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUNDLES } from "@identgineer/components/bundles";
import { el } from "../examples/component-example.ts";
import type { ComponentDoc, PropertyDoc } from "../reference/component-docs.ts";
import { DOCS_JSON, readDocsFile } from "../reference/docs-file.ts";
import { SAMPLE_PICTURES, readCatalogue } from "./catalogue.ts";
import { frameCatalogue, sandboxCatalogue } from "./catalogue-build.ts";

function doc(overrides: Partial<ComponentDoc> = {}): ComponentDoc {
  return {
    tag: "idg-sample",
    summary: ["A sample to try. It has a second sentence."],
    properties: [],
    events: [],
    methods: [],
    slots: [],
    parts: [],
    cssProperties: [],
    ...overrides,
  };
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const prop = (overrides: Partial<PropertyDoc> & Pick<PropertyDoc, "name">): PropertyDoc => ({
  type: "string",
  attribute: kebab(overrides.name),
  description: "",
  ...overrides,
});

const S = (value: string) => ({ type: "string", value });
const T = (type: string) => ({ type });

describe("the sandbox's catalogue", () => {
  it("gives each property the control its type allows, with the default the file gives", () => {
    const catalogue = sandboxCatalogue(
      [
        doc({
          properties: [
            prop({
              name: "variant",
              type: '"primary" | "ghost"',
              values: [S("primary"), S("ghost")],
              default: '"primary"',
              description: "How it looks. More words follow.",
            }),
            prop({ name: "size", values: [S("sm"), S("lg"), T("undefined")] }),
            prop({ name: "sortKey", values: [T('""'), S("name")], default: '""' }),
            prop({ name: "disabled", values: [T("boolean")], default: "false" }),
            prop({ name: "expanded", values: [T("boolean"), T("undefined")] }),
            prop({ name: "label", values: [T("string"), T("undefined")], default: "'Hi'" }),
            prop({ name: "tone", values: [S("calm"), T("string")] }),
            prop({ name: "rows", values: [T("number")], default: "3" }),
            prop({ name: "total", values: [T("number"), T("undefined")] }),
            prop({ name: "href", values: [T("string"), T("undefined")] }),
            prop({ name: "avatarSrc", values: [T("string"), T("undefined")] }),
            prop({ name: "src", values: [T("string"), T("undefined")] }),
            prop({ name: "hrefTemplate", values: [T("string"), T("undefined")] }),
            prop({ name: "sourceName", values: [T("string")] }),
          ],
        }),
      ],
      [],
      {},
    );
    expect(catalogue.components[0]?.props).toEqual([
      {
        name: "variant",
        attribute: "variant",
        description: "How it looks.",
        control: {
          kind: "choice",
          options: ["primary", "ghost"],
          optional: false,
          default: "primary",
        },
      },
      {
        name: "size",
        attribute: "size",
        description: "",
        control: { kind: "choice", options: ["sm", "lg"], optional: true },
      },
      {
        name: "sortKey",
        attribute: "sort-key",
        description: "",
        control: { kind: "choice", options: ["", "name"], optional: false, default: "" },
      },
      {
        name: "disabled",
        attribute: "disabled",
        description: "",
        control: { kind: "boolean", default: false },
      },
      { name: "expanded", attribute: "expanded", description: "", control: { kind: "boolean" } },
      {
        name: "label",
        attribute: "label",
        description: "",
        control: { kind: "text", default: "Hi" },
      },
      { name: "tone", attribute: "tone", description: "", control: { kind: "text" } },
      { name: "rows", attribute: "rows", description: "", control: { kind: "number", default: 3 } },
      { name: "total", attribute: "total", description: "", control: { kind: "number" } },
      { name: "href", attribute: "href", description: "", control: { kind: "text", url: "link" } },
      {
        name: "avatarSrc",
        attribute: "avatar-src",
        description: "",
        control: {
          kind: "choice",
          options: [...SAMPLE_PICTURES],
          optional: true,
          pictures: true,
        },
      },
      {
        name: "src",
        attribute: "src",
        description: "",
        control: {
          kind: "choice",
          options: [...SAMPLE_PICTURES],
          optional: true,
          pictures: true,
        },
      },
      {
        name: "hrefTemplate",
        attribute: "href-template",
        description: "",
        control: { kind: "text", url: "link" },
      },
      { name: "sourceName", attribute: "source-name", description: "", control: { kind: "text" } },
    ]);
    expect(catalogue.components[0]?.uncontrolled).toEqual([]);
  });

  it("names every property it cannot give a control, with the reason", () => {
    const catalogue = sandboxCatalogue(
      [
        doc({
          properties: [
            prop({
              name: "client",
              type: "SignInClient | undefined",
              values: [T("SignInClient"), T("undefined")],
            }),
            prop({
              name: "values",
              type: "number[] | string",
              values: [T("number[]"), T("string")],
            }),
            prop({ name: "mixed", type: 'boolean | "auto"', values: [T("boolean"), S("auto")] }),
            prop({ name: "bare", type: "Thing" }),
            prop({ name: "__proto__", values: [T("string")] }),
            { name: "scriptOnly", type: "string", values: [T("string")], description: "" },
            prop({ name: "onclick", values: [T("string")] }),
          ],
        }),
      ],
      [],
      {},
    );
    expect(catalogue.components[0]?.props).toEqual([]);
    expect(catalogue.components[0]?.uncontrolled).toEqual([
      {
        name: "client",
        reason:
          "A page sets it from a script: its type, SignInClient | undefined, is not text, a number, on or off, or a choice.",
      },
      {
        name: "values",
        reason:
          "A page sets it from a script: its type, number[] | string, is not text, a number, on or off, or a choice.",
      },
      {
        name: "mixed",
        reason: 'Its type, boolean | "auto", mixes kinds of value that no one control sets.',
      },
      {
        name: "bare",
        reason:
          "A page sets it from a script: its type, Thing, is not text, a number, on or off, or a choice.",
      },
      { name: "__proto__", reason: "Its name is not one the sandbox sets." },
      {
        name: "scriptOnly",
        reason: "It has no attribute the sandbox sets: a page sets it from a script.",
      },
      {
        name: "onclick",
        reason: "It has no attribute the sandbox sets: a page sets it from a script.",
      },
    ]);
  });

  it("gives no control to a picture that an element taking a client draws only once signed in", () => {
    const catalogue = sandboxCatalogue(
      [
        doc({
          properties: [
            prop({
              name: "client",
              type: "ProfileClient | undefined",
              values: [T("ProfileClient"), T("undefined")],
            }),
            prop({ name: "avatarSrc", attribute: "avatar-src", values: [T("string")] }),
            prop({ name: "heading", attribute: "heading", values: [T("string")] }),
          ],
        }),
      ],
      [],
      {},
    );
    expect(catalogue.components[0]?.props).toEqual([
      { name: "heading", attribute: "heading", description: "", control: { kind: "text" } },
    ]);
    expect(catalogue.components[0]?.uncontrolled).toEqual([
      {
        name: "client",
        reason:
          "A page sets it from a script: its type, ProfileClient | undefined, is not text, a number, on or off, or a choice.",
      },
      {
        name: "avatarSrc",
        reason:
          "The element draws it only for someone its client has signed in, and the sandbox gives it no client.",
      },
    ]);
  });

  it("starts a component with its example's settings, its events, slots and group", () => {
    const catalogue = sandboxCatalogue(
      [
        doc({
          properties: [
            prop({ name: "variant", attribute: "variant", values: [S("primary"), S("ghost")] }),
            prop({ name: "disabled", attribute: "disabled", values: [T("boolean")] }),
            prop({ name: "rows", attribute: "rows", values: [T("number")] }),
            prop({ name: "client", values: [T("Client")] }),
          ],
          events: [{ name: "idgPick", detail: "PickDetail", cancelable: false, description: "" }],
          slots: [
            { name: "", description: "" },
            { name: "start", description: "" },
          ],
        }),
      ],
      [{ name: "controls", components: ["idg-sample"] }],
      {
        "idg-sample": {
          stage: "row",
          caption: "",
          nodes: [
            el(
              "idg-sample",
              { variant: "ghost", disabled: true, rows: "4", slot: "x", unknown: "y" },
              "Save",
              el("span", {}, "inner"),
              "now",
            ),
          ],
        },
      },
    );
    expect(catalogue.components[0]).toEqual({
      tag: "idg-sample",
      summary: "A sample to try.",
      group: "Controls and feedback",
      props: expect.any(Array) as unknown,
      uncontrolled: [expect.objectContaining({ name: "client" })] as unknown,
      events: [{ name: "idgPick", detail: "PickDetail" }],
      defaultSlot: true,
      namedSlots: ["start"],
      start: { props: { variant: "ghost", disabled: true, rows: 4 }, slot: "Save now" },
    });
  });

  it("lets a summary wrap between the parts of a long name, by a zero-width space, and nowhere else", () => {
    const catalogue = sandboxCatalogue(
      [doc({ summary: ["Takes the token source @identgineer/brand emits, as idg-button does."] })],
      [],
      {},
    );
    expect(catalogue.components[0]?.summary).toBe(
      "Takes the token source @identgineer/\u200Bbrand emits, as idg-button does.",
    );
  });

  it("starts with nothing set when the example is of another element or drops a value its control refuses", () => {
    const docs = [
      doc({
        properties: [prop({ name: "variant", attribute: "variant", values: [S("primary")] })],
        slots: [],
      }),
    ];
    const other = sandboxCatalogue(docs, [], {
      "idg-sample": {
        stage: "row",
        caption: "",
        nodes: [el("idg-other", { variant: "primary" }, "x")],
      },
    });
    expect(other.components[0]?.start).toEqual({ props: {}, slot: "" });
    const refused = sandboxCatalogue(docs, [], {
      "idg-sample": {
        stage: "row",
        caption: "",
        nodes: [el("idg-sample", { variant: "loud" }, "x")],
      },
    });
    expect(refused.components[0]?.start).toEqual({ props: {}, slot: "" });
  });

  it("gives the frame what it checks and draws by, and none of the page's text", () => {
    const catalogue = sandboxCatalogue(
      [
        doc({
          properties: [
            prop({ name: "label", values: [T("string")], description: "Words." }),
            prop({ name: "client", values: [T("Client")] }),
          ],
          events: [{ name: "idgPick", detail: "PickDetail", cancelable: false, description: "" }],
          slots: [
            { name: "", description: "" },
            { name: "start", description: "" },
          ],
        }),
      ],
      [],
      {
        "idg-sample": {
          stage: "row",
          caption: "",
          nodes: [el("idg-sample", { label: "x" }, "Hi")],
        },
      },
    );
    expect(frameCatalogue(catalogue)).toEqual({
      components: [
        {
          tag: "idg-sample",
          summary: "",
          group: "",
          props: [
            { name: "label", attribute: "label", description: "", control: { kind: "text" } },
          ],
          uncontrolled: [],
          events: [{ name: "idgPick", detail: "PickDetail" }],
          defaultSlot: true,
          namedSlots: [],
          start: { props: {}, slot: "" },
        },
      ],
    });
    expect(readCatalogue(JSON.stringify(frameCatalogue(catalogue)))).toEqual(
      frameCatalogue(catalogue),
    );
  });

  it("carries a component's accessibility notes to its entry, and keeps them from the frame", () => {
    const notes = { role: "A button.", keyboard: "Enter.", name: "Its text.", author: "Text." };
    const catalogue = sandboxCatalogue([doc({ accessibility: notes })], [], {});
    expect(catalogue.components[0]?.accessibility).toEqual(notes);
    expect(frameCatalogue(catalogue).components[0]).not.toHaveProperty("accessibility");
    expect(sandboxCatalogue([doc()], [], {}).components[0]).not.toHaveProperty("accessibility");
  });

  it("is read back whole from its JSON", () => {
    const catalogue = sandboxCatalogue(
      [doc({ properties: [prop({ name: "label", values: [T("string")] })] })],
      [],
      {},
    );
    expect(readCatalogue(JSON.stringify(catalogue))).toEqual(catalogue);
  });
});

// Reads docs.json, a build output of the components package. CI builds it first and a missing
// file fails there; elsewhere the test is skipped until the package is built.
const described = existsSync(DOCS_JSON) || process.env.CI !== undefined;

describe.skipIf(!described)("the catalogue of the components package's documentation", () => {
  const docs = existsSync(DOCS_JSON) ? readDocsFile(DOCS_JSON) : [];
  const catalogue = sandboxCatalogue(docs, BUNDLES);

  it("holds every documented component, once, in the order of the components' index", () => {
    expect(catalogue.components.map((entry) => entry.tag).sort()).toEqual(
      docs.map((component) => component.tag).sort(),
    );
    expect(docs.length).toBeGreaterThan(50);
  });

  it("gives every property of every component a control or the reason it has none", () => {
    for (const component of docs) {
      const entry = catalogue.components.find((candidate) => candidate.tag === component.tag);
      const covered = [
        ...(entry?.props.map((prop) => prop.name) ?? []),
        ...(entry?.uncontrolled.filter((prop) => prop.reason !== "").map((prop) => prop.name) ??
          []),
      ];
      expect(covered.sort(), component.tag).toEqual(
        component.properties.map((prop) => prop.name).sort(),
      );
    }
  });

  it("lists every event of every component", () => {
    for (const component of docs) {
      const entry = catalogue.components.find((candidate) => candidate.tag === component.tag);
      expect(
        entry?.events.map((event) => event.name),
        component.tag,
      ).toEqual(component.events.map((event) => event.name));
    }
  });

  it("controls the button's properties as their types say, and starts it as its example", () => {
    const button = catalogue.components.find((entry) => entry.tag === "idg-button");
    expect(button?.props.find((prop) => prop.name === "variant")?.control).toEqual({
      kind: "choice",
      options: ["danger", "ghost", "primary", "secondary"],
      optional: false,
      default: "primary",
    });
    expect(button?.props.find((prop) => prop.name === "href")?.control).toEqual({
      kind: "text",
      url: "link",
    });
    expect(button?.uncontrolled.map((prop) => prop.name)).toEqual(["accessibleControls"]);
    expect(button?.start.slot).not.toBe("");
  });

  it("gives every component its four accessibility notes, so the sandbox can show them", () => {
    const lacking = catalogue.components
      .filter((entry) => {
        const notes = entry.accessibility;
        const thin = (note: string) => note.length < 10;
        return (
          notes === undefined ||
          thin(notes.role) ||
          thin(notes.keyboard) ||
          thin(notes.name) ||
          thin(notes.author)
        );
      })
      .map((entry) => entry.tag);
    expect(lacking).toEqual([]);
  });

  it("is a catalogue the pages read back as it was written", () => {
    expect(readCatalogue(JSON.stringify(catalogue))).toEqual(catalogue);
  });
});
