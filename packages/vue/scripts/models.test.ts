import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readElements } from "../../../scripts/wrapper-generator/read-elements.ts";
import { checkModels, MODELS, modelCandidates, type ElementModel } from "./models.ts";

const elements = readElements(
  readFileSync(
    fileURLToPath(new URL("../../components/src/components.d.ts", import.meta.url)),
    "utf8",
  ),
);

function modelOf(tag: string): ElementModel {
  const model = MODELS[tag];
  if (model === undefined) throw new Error(`${tag} has no model`);
  return model;
}

describe("the elements that have a v-model", () => {
  it("are these, with the property and the event that each one pairs: a reviewed table", () => {
    expect(
      Object.entries(MODELS).map(([tag, { property, event }]) => `${tag}: ${property} / ${event}`),
    ).toEqual([
      "idg-checkbox: checked / idgChange",
      "idg-input: value / idgInput",
      "idg-property-picker: value / idgChange",
      "idg-radio-group: value / idgChange",
      "idg-select: value / idgChange",
      "idg-switch: checked / idgChange",
      "idg-tabs: value / idgChange",
      "idg-textarea: value / idgInput",
    ]);
  });

  it("are exactly the elements with a `value` or `checked` property and an idgChange or idgInput event", () => {
    // The rule behind the table: a new element that fits it fails here until it is decided.
    expect(modelCandidates(elements).sort()).toEqual(Object.keys(MODELS).sort());
  });

  it("report what does not agree, naming the element", () => {
    const input = modelOf("idg-input");
    const changed = (override: Partial<ElementModel>) => () => {
      checkModels(elements, { "idg-input": { ...input, ...override } });
    };
    expect(changed({ property: "nothing" as ElementModel["property"] })).toThrow(
      /idg-input.*"nothing"/,
    );
    expect(changed({ event: "idgNothing" })).toThrow(/idg-input.*idgNothing/);
    expect(changed({ detail: "CheckedDetail" })).toThrow(/idg-input.*ValueDetail/);
    expect(() => {
      checkModels(elements, { "idg-missing": input });
    }).toThrow(/idg-missing/);
  });

  it("report nothing for what agrees", () => {
    expect(() => {
      checkModels(elements, MODELS);
    }).not.toThrow();
  });
});
