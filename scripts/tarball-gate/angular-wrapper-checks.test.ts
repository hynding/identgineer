import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readElements, type ElementDeclaration } from "../wrapper-generator/read-elements.ts";
import { wrapperChecks } from "./angular-wrapper-checks.ts";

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
  it("holds a directive's type, its element, its first property and its first event's detail and target", () => {
    const text = wrapperChecks([input], MODELS);
    expect(text).toContain('import { IdgInput } from "@identgineer/angular";');
    expect(text).toContain(
      [
        "export type IdgInputChecks = [",
        "  Holds<Same<IsAny<IdgInput>, false>>,",
        '  Holds<Same<IdgInput["element"], HTMLIdgInputElement>>,',
        '  Holds<Same<IsAny<IdgInput["value"]>, false>>,',
        '  Holds<Same<IsAny<Emitted<IdgInput["idgInput"]>["detail"]>, false>>,',
        '  Holds<Same<Emitted<IdgInput["idgInput"]>["target"], HTMLIdgInputElement>>,',
        "];",
      ].join("\n"),
    );
  });

  it("binds that property and that event in a template of the directive's tag, strictly typed", () => {
    expect(wrapperChecks([input], MODELS)).toContain(
      [
        "@Component({",
        '  selector: "check-idg-input",',
        "  imports: [IdgInput],",
        '  template: `<idg-input [value]="property" (idgInput)="take($event)"></idg-input>`,',
        "})",
        "export class IdgInputCheck {",
        '  property: IdgInput["value"] = undefined as unknown as IdgInput["value"];',
        '  take(event: Emitted<IdgInput["idgInput"]>): void {',
        "    void event;",
        "  }",
        "}",
      ].join("\n"),
    );
  });

  it("writes only the tag, the directive and its element for an element with no property and no event", () => {
    const text = wrapperChecks([toastRegion], MODELS);
    expect(text).toContain(
      [
        "export type IdgToastRegionChecks = [",
        "  Holds<Same<IsAny<IdgToastRegion>, false>>,",
        '  Holds<Same<IdgToastRegion["element"], HTMLIdgToastRegionElement>>,',
        "];",
      ].join("\n"),
    );
    expect(text).toContain("  template: `<idg-toast-region></idg-toast-region>`,");
    expect(text).toContain("export class IdgToastRegionCheck {}");
  });

  it("holds the value accessor of the forms entry, on a form control of every element with a model", () => {
    const text = wrapperChecks([input, toastRegion], MODELS);
    expect(text).toContain('import { IdgValueAccessor } from "@identgineer/angular/forms";');
    expect(text).toContain("Holds<Same<IsAny<IdgValueAccessor>, false>>");
    expect(text).toContain("Holds<IdgValueAccessor extends ControlValueAccessor ? true : false>");
    expect(text).toContain("imports: [ReactiveFormsModule, IdgValueAccessor, IdgInput],");
    expect(text).toContain('<idg-input [formControl]="control"></idg-input>');
    expect(text).not.toContain('<idg-toast-region [formControl]="control">');
  });

  it("holds toast to facts too", () => {
    const text = wrapperChecks([input], MODELS);
    expect(text).toContain(
      'import { toast, type ToastHandle, type ToastOptions } from "@identgineer/angular";',
    );
    expect(text).toContain("Holds<Same<Parameters<typeof toast>, [options: ToastOptions]>>");
  });

  it("writes a block and a component for every element the components declare", () => {
    const declarations = readFileSync(
      fileURLToPath(new URL("../../packages/components/src/components.d.ts", import.meta.url)),
      "utf8",
    );
    const elements = readElements(declarations);
    const text = wrapperChecks(elements, MODELS);
    expect(elements.length).toBeGreaterThan(30);
    for (const element of elements) {
      expect(text, element.name).toContain(`export type ${element.name}Checks = [`);
      expect(text, element.name).toContain(`export class ${element.name}Check {`);
    }
  });
});
