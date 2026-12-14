// For the gate's consumer project: a block of type assertions and a component for each Angular
// directive, written from the components' declarations, and compiled by Angular's compiler with strict
// templates. A directive whose type decays to `any` (a missing declaration file, a broken import)
// would accept any input and any event, so every directive is held to the same few facts: it is not
// `any`, its `element` is the element, its first property and its first event's detail are not `any`,
// and the event's target is the element. Its component binds that property and that event on the
// directive's tag, which only checks when the tag is the directive's selector, the property one of its
// inputs, and the event one of its outputs, typed: Angular would otherwise give the handler a DOM
// `Event`. The forms entry is held to the elements that have a model.
import type { ElementDeclaration } from "../wrapper-generator/read-elements.ts";
import { toastChecks, TYPE_HELPERS } from "./wrapper-check-helpers.ts";

const ANGULAR_HELPERS = `
type Emitted<Output> = Output extends OutputEmitterRef<infer Value> ? Value : never;
`;

function factsBlock(element: ElementDeclaration): string {
  const directive = element.name;
  const facts = [
    `Holds<Same<IsAny<${directive}>, false>>`,
    `Holds<Same<${directive}["element"], HTML${directive}Element>>`,
  ];
  const property = element.properties[0] ?? element.attributes[0];
  if (property !== undefined) {
    facts.push(`Holds<Same<IsAny<${directive}[${JSON.stringify(property)}]>, false>>`);
  }
  const event = element.events[0];
  if (event !== undefined) {
    const emitted = `Emitted<${directive}[${JSON.stringify(event.event)}]>`;
    facts.push(
      `Holds<Same<IsAny<${emitted}["detail"]>, false>>`,
      `Holds<Same<${emitted}["target"], HTML${directive}Element>>`,
    );
  }
  return `export type ${directive}Checks = [\n  ${facts.join(",\n  ")},\n];`;
}

function componentBlock(element: ElementDeclaration): string {
  const directive = element.name;
  const property = element.properties[0] ?? element.attributes[0];
  const event = element.events[0];
  const bindings = [
    ...(property === undefined ? [] : [`[${property}]="property"`]),
    ...(event === undefined ? [] : [`(${event.event})="take($event)"`]),
  ];
  const opening = [element.tag, ...bindings].join(" ");
  const members = [
    ...(property === undefined
      ? []
      : [
          `  property: ${directive}[${JSON.stringify(property)}] = undefined as unknown as ${directive}[${JSON.stringify(property)}];`,
        ]),
    ...(event === undefined
      ? []
      : [
          `  take(event: Emitted<${directive}[${JSON.stringify(event.event)}]>): void {\n    void event;\n  }`,
        ]),
  ];
  return [
    "@Component({",
    `  selector: "check-${element.tag}",`,
    `  imports: [${directive}],`,
    `  template: \`<${opening}></${element.tag}>\`,`,
    "})",
    `export class ${directive}Check {${members.length === 0 ? "" : `\n${members.join("\n")}\n`}}`,
  ].join("\n");
}

function formsBlock(elements: readonly ElementDeclaration[]): string {
  const directives = elements.map((element) => element.name);
  const template = elements
    .map((element) => `    <${element.tag} [formControl]="control"></${element.tag}>`)
    .join("\n");
  return [
    "export type FormsChecks = [",
    "  Holds<Same<IsAny<IdgValueAccessor>, false>>,",
    "  Holds<IdgValueAccessor extends ControlValueAccessor ? true : false>,",
    "];",
    "@Component({",
    '  selector: "check-forms",',
    `  imports: [ReactiveFormsModule, IdgValueAccessor, ${directives.join(", ")}],`,
    `  template: \`\n${template}\n  \`,`,
    "})",
    "export class FormsCheck {",
    "  control = new FormControl<unknown>(null);",
    "}",
  ].join("\n");
}

export function wrapperChecks(
  elements: readonly ElementDeclaration[],
  models: Readonly<Record<string, unknown>>,
): string {
  const toast = toastChecks("@identgineer/angular");
  const withModel = elements.filter((element) => element.tag in models);
  return [
    'import { Component, type OutputEmitterRef } from "@angular/core";',
    'import { FormControl, ReactiveFormsModule, type ControlValueAccessor } from "@angular/forms";',
    `import { ${elements.map((element) => element.name).join(", ")} } from "@identgineer/angular";`,
    'import { IdgValueAccessor } from "@identgineer/angular/forms";',
    toast.importLine,
    TYPE_HELPERS,
    ANGULAR_HELPERS,
    ...elements.flatMap((element) => [factsBlock(element), componentBlock(element)]),
    formsBlock(withModel),
    toast.block,
    ``,
  ].join("\n");
}
