// For the consumer project of the gate: one block of type assertions for each wrapper, written from
// the components' declarations. A wrapper whose type decays to `any` (a missing declaration file, a
// broken import) would accept any prop and ref, so every wrapper is held to the same few facts: the
// component, its props, a property, an event's detail and its ref are not `any`, and the ref is the
// element.
import type { ElementDeclaration } from "../../packages/react/scripts/read-elements.ts";

const HELPERS = `
type IsAny<Value> = 0 extends 1 & Value ? true : false;
type Same<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
    ? true
    : false;
type Holds<Fact extends true> = Fact;
`;

function wrapperBlock(element: ElementDeclaration): string {
  const component = `typeof ${element.name}`;
  const props = `${element.name}Props`;
  const facts = [
    `Holds<Same<IsAny<${component}>, false>>`,
    `Holds<Same<IsAny<${props}>, false>>`,
    `Holds<Same<React.ComponentRef<${component}>, HTML${element.name}Element>>`,
  ];
  const property = element.properties[0] ?? element.attributes[0];
  if (property !== undefined) {
    facts.push(`Holds<Same<IsAny<${props}[${JSON.stringify(property)}]>, false>>`);
  }
  const event = element.events[0];
  if (event !== undefined) {
    const handler = `NonNullable<${props}[${JSON.stringify(event.handler)}]>`;
    facts.push(`Holds<Same<IsAny<Parameters<${handler}>[0]["detail"]>, false>>`);
  }
  return `export type ${element.name}Checks = [\n  ${facts.join(",\n  ")},\n];`;
}

export function wrapperChecks(elements: readonly ElementDeclaration[]): string {
  const names = elements.map((element) => `${element.name}, type ${element.name}Props`);
  return [
    `import type * as React from "react";`,
    `import { ${names.join(", ")} } from "@identgineer/react";`,
    HELPERS,
    ...elements.map(wrapperBlock),
    `export {};`,
    ``,
  ].join("\n");
}
