// For the consumer project of the gate: one block of type assertions for each Vue wrapper, written from
// the components' declarations. A wrapper whose type decays to `any` (a missing declaration file, a
// broken import) would accept any prop, event and ref, so every wrapper is held to the same few facts:
// the component, its props, a property, an event's detail, its emit, its slots and the type of its
// `$el` are not `any`, and the `$el` is the element; and a wrapper with a model types it as the
// property it stands for.
import type { ElementDeclaration } from "../wrapper-generator/read-elements.ts";
import { toastChecks, TYPE_HELPERS } from "./wrapper-check-helpers.ts";

function wrapperBlock(
  element: ElementDeclaration,
  model: { readonly property: string } | undefined,
): string {
  const component = `typeof ${element.name}`;
  const props = `${element.name}Props`;
  const instance = `InstanceType<${component}>`;
  const facts = [
    `Holds<Same<IsAny<${component}>, false>>`,
    `Holds<Same<IsAny<${props}>, false>>`,
    `Holds<Same<${instance}["$el"], HTML${element.name}Element>>`,
    `Holds<Same<IsAny<${instance}["$props"]>, false>>`,
    `Holds<Same<IsAny<${instance}["$emit"]>, false>>`,
    `Holds<Same<IsAny<${instance}["$slots"]>, false>>`,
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
  if (model !== undefined) {
    const own = `${props}[${JSON.stringify(model.property)}]`;
    facts.push(
      // A model of text may be a number too: Vue applies \`v-model.number\` to any component's update.
      `Holds<Same<${props}["modelValue"], ${own} | (NonNullable<${own}> extends string ? number : never)>>`,
      `Holds<Same<Parameters<NonNullable<${props}["onUpdate:modelValue"]>>[0], NonNullable<${own}>>>`,
      `Holds<Same<Parameters<NonNullable<${props}["onUpdate:${model.property}"]>>[0], NonNullable<${own}>>>`,
    );
  }
  return `export type ${element.name}Checks = [\n  ${facts.join(",\n  ")},\n];`;
}

export function wrapperChecks(
  elements: readonly ElementDeclaration[],
  models: Readonly<Record<string, { readonly property: string }>>,
): string {
  const names = elements.map((element) => `${element.name}, type ${element.name}Props`);
  const toast = toastChecks("@identgineer/vue");
  return [
    `import { ${names.join(", ")} } from "@identgineer/vue";`,
    toast.importLine,
    TYPE_HELPERS,
    ...elements.map((element) => wrapperBlock(element, models[element.tag])),
    toast.block,
    `export {};`,
    ``,
  ].join("\n");
}
