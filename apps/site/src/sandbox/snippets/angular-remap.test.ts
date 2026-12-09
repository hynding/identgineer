import { describe, expect, it } from "vitest";
import { BUNDLES } from "@identgineer/components/bundles";
import { readDocsFile } from "../../reference/docs-file.ts";
import { sandboxCatalogue } from "../catalogue-build.ts";
import { startState } from "../state.ts";
import { ANGULAR_REMAPPED_PROPERTIES, angularSnippet } from "./angular.ts";
import { INPUT, stateOf, CATALOGUE } from "./fixtures.ts";

describe("a property Angular maps to another one when it is bound", () => {
  it("is written as an attribute for a flag, as [readonly] would set readOnly, which the element lacks", () => {
    const state = stateOf("idg-input", { readonly: true, required: true, label: "Email" });
    expect(angularSnippet(state, INPUT, CATALOGUE).code.split("\n\n")[0]).toBe(
      '<!-- example.component.html -->\n<idg-input\n  label="Email"\n  [required]="true"\n  readonly\n  (idgInput)="onIdgInput($event)"\n  (idgChange)="onIdgChange($event)"\n></idg-input>',
    );
  });

  it("is written as an attribute for a number", () => {
    const entry = {
      ...INPUT,
      props: [
        {
          name: "tabindex",
          attribute: "tabindex",
          description: "",
          control: { kind: "number" as const },
        },
      ],
    };
    expect(
      angularSnippet(stateOf("idg-input", { tabindex: 3 }), entry, CATALOGUE).code.split("\n\n")[0],
    ).toBe(
      '<!-- example.component.html -->\n<idg-input\n  tabindex="3"\n  (idgInput)="onIdgInput($event)"\n  (idgChange)="onIdgChange($event)"\n></idg-input>',
    );
  });

  it("is named by no flag or number of the library as a binding", () => {
    const catalogue = sandboxCatalogue(readDocsFile(), BUNDLES);
    const problems: string[] = [];
    for (const entry of catalogue.components) {
      for (const prop of entry.props) {
        const kind = prop.control.kind;
        if (kind !== "boolean" && kind !== "number") continue;
        const value = kind === "number" ? 7 : true;
        const code = angularSnippet(
          { ...startState(entry), props: { [prop.name]: value } },
          entry,
          catalogue,
        ).code;
        const bound = code.includes(`[${prop.name}]=`);
        if (bound && ANGULAR_REMAPPED_PROPERTIES.has(prop.name)) {
          problems.push(`${entry.tag}.${prop.name} is bound though Angular remaps its name`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("names exactly the six names Angular's schema registry maps", () => {
    expect([...ANGULAR_REMAPPED_PROPERTIES].sort()).toEqual([
      "class",
      "for",
      "formaction",
      "innerHtml",
      "readonly",
      "tabindex",
    ]);
  });
});
