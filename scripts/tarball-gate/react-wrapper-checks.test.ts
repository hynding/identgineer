import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readElements, type ElementDeclaration } from "../wrapper-generator/read-elements.ts";
import { wrapperChecks } from "./react-wrapper-checks.ts";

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
const formOnly: ElementDeclaration = {
  tag: "idg-x",
  name: "IdgX",
  properties: [],
  booleanProperties: [],
  attributes: ["form"],
  events: [],
};

describe("wrapperChecks", () => {
  it("holds a wrapper's component, props, first property, first event's detail and ref", () => {
    const text = wrapperChecks([input]);
    expect(text).toContain('import { IdgInput, type IdgInputProps } from "@identgineer/react";');
    expect(text).toContain("Holds<Same<IsAny<typeof IdgInput>, false>>");
    expect(text).toContain("Holds<Same<IsAny<IdgInputProps>, false>>");
    expect(text).toContain('Holds<Same<IsAny<IdgInputProps["value"]>, false>>');
    expect(text).toContain(
      'Holds<Same<IsAny<Parameters<NonNullable<IdgInputProps["onIdgInput"]>>[0]["detail"]>, false>>',
    );
    expect(text).toContain("Holds<Same<React.ComponentRef<typeof IdgInput>, HTMLIdgInputElement>>");
  });

  it("skips what an element does not have, and falls back to an attribute for the property", () => {
    const text = wrapperChecks([toastRegion, formOnly]);
    expect(text).not.toContain('IdgToastRegionProps["');
    expect(text).not.toContain("detail");
    expect(text).toContain('IsAny<IdgXProps["form"]>');
  });

  it("holds toast to facts too: typed as anything, it would take any argument and return anything", () => {
    const text = wrapperChecks([input]);
    expect(text).toContain(
      'import { toast, type ToastHandle, type ToastOptions } from "@identgineer/react";',
    );
    expect(text).toContain("export type ToastChecks = [");
    for (const fact of [
      "Holds<Same<IsAny<typeof toast>, false>>",
      "Holds<Same<IsAny<ToastOptions>, false>>",
      "Holds<Same<IsAny<ToastHandle>, false>>",
      "Holds<Same<Parameters<typeof toast>, [options: ToastOptions]>>",
      "Holds<Same<ReturnType<typeof toast>, ToastHandle>>",
      'Holds<Same<ToastOptions["title"], string>>',
      'Holds<Same<ToastHandle["dismiss"], () => void>>',
    ]) {
      expect(text, fact).toContain(fact);
    }
  });

  it("is the same text for the same elements", () => {
    expect(wrapperChecks([input, toastRegion])).toBe(wrapperChecks([input, toastRegion]));
  });

  it("writes a block for every element the components declare", () => {
    const declarations = readFileSync(
      fileURLToPath(new URL("../../packages/components/src/components.d.ts", import.meta.url)),
      "utf8",
    );
    const elements = readElements(declarations);
    const text = wrapperChecks(elements);
    expect(elements.length).toBeGreaterThan(30);
    for (const element of elements) {
      expect(text, element.name).toContain(`export type ${element.name}Checks = [`);
    }
  });
});
