import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readElements, type ElementDeclaration } from "../wrapper-generator/read-elements.ts";
import { wrapperChecks } from "./vue-wrapper-checks.ts";

const input: ElementDeclaration = {
  tag: "idg-input",
  name: "IdgInput",
  properties: ["value", "disabled"],
  booleanProperties: ["disabled"],
  attributes: ["form"],
  events: [{ handler: "onIdgInput", event: "idgInput", detail: "ValueDetail" }],
};
const toastRegion: ElementDeclaration = {
  tag: "idg-toast-region",
  name: "IdgToastRegion",
  properties: [],
  booleanProperties: [],
  attributes: [],
  events: [],
};
const MODELS = { "idg-input": { property: "value" } };

describe("wrapperChecks", () => {
  it("holds a wrapper's component, props, first property, first event's detail and element", () => {
    const text = wrapperChecks([input], MODELS);
    expect(text).toContain('import { IdgInput, type IdgInputProps } from "@identgineer/vue";');
    expect(text).toContain("Holds<Same<IsAny<typeof IdgInput>, false>>");
    expect(text).toContain("Holds<Same<IsAny<IdgInputProps>, false>>");
    expect(text).toContain('Holds<Same<IsAny<IdgInputProps["value"]>, false>>');
    expect(text).toContain(
      'Holds<Same<IsAny<Parameters<NonNullable<IdgInputProps["onIdgInput"]>>[0]["detail"]>, false>>',
    );
    expect(text).toContain(
      'Holds<Same<InstanceType<typeof IdgInput>["$el"], HTMLIdgInputElement>>',
    );
  });

  it("holds what the wrapper adds: its emit, its slots, and the model's type", () => {
    const text = wrapperChecks([input], MODELS);
    expect(text).toContain('Holds<Same<IsAny<InstanceType<typeof IdgInput>["$emit"]>, false>>');
    expect(text).toContain('Holds<Same<IsAny<InstanceType<typeof IdgInput>["$slots"]>, false>>');
    expect(text).toContain('Holds<Same<IsAny<InstanceType<typeof IdgInput>["$props"]>, false>>');
    expect(text).toContain(
      'Holds<Same<IdgInputProps["modelValue"], IdgInputProps["value"] | (NonNullable<IdgInputProps["value"]> extends string ? number : never)>>',
    );
    expect(text).toContain(
      'Holds<Same<Parameters<NonNullable<IdgInputProps["onUpdate:modelValue"]>>[0], NonNullable<IdgInputProps["value"]>>>',
    );
  });

  it("skips what an element does not have: no event, no model", () => {
    const text = wrapperChecks([toastRegion], MODELS);
    expect(text).not.toContain('IdgToastRegionProps["');
    expect(text).not.toContain("detail");
    expect(text).not.toContain("modelValue");
  });

  it("holds toast to facts too", () => {
    const text = wrapperChecks([input], MODELS);
    expect(text).toContain(
      'import { toast, type ToastHandle, type ToastOptions } from "@identgineer/vue";',
    );
    expect(text).toContain("Holds<Same<Parameters<typeof toast>, [options: ToastOptions]>>");
    expect(text).toContain("Holds<Same<ReturnType<typeof toast>, ToastHandle>>");
  });

  it("is the same text for the same elements", () => {
    expect(wrapperChecks([input, toastRegion], MODELS)).toBe(
      wrapperChecks([input, toastRegion], MODELS),
    );
  });

  it("writes a block for every element the components declare", () => {
    const declarations = readFileSync(
      fileURLToPath(new URL("../../packages/components/src/components.d.ts", import.meta.url)),
      "utf8",
    );
    const elements = readElements(declarations);
    const text = wrapperChecks(elements, MODELS);
    expect(elements.length).toBeGreaterThan(30);
    for (const element of elements) {
      expect(text, element.name).toContain(`export type ${element.name}Checks = [`);
    }
  });
});
