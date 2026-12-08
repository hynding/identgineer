import type { CatalogueEntry } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { formatElement } from "./format.ts";
import {
  hasEdgeOrRepeatedSpace,
  htmlAttributeValue,
  isPlainAngularAttribute,
  isPlainAngularText,
  jsStringLiteral,
} from "./escape.ts";
import {
  detailComment,
  handlerSuffix,
  loggedOf,
  snippetModel,
  type SlotNode,
  type Snippet,
  type SnippetProp,
} from "./model.ts";

/** Characters of a string inside `{{ }}` that the template could read before the expression does. */
const INTERPOLATED = "{}<>&@";

/**
 * Text as a static attribute where Angular takes it as it is, and otherwise as a binding of the
 * attribute to a string literal (`[attr.name]`), which Angular reads as an expression, never as
 * interpolation. A property binding would take the property's name, not the attribute's.
 */
function writeProp(prop: SnippetProp): string {
  switch (prop.value.kind) {
    case "flag":
      return `[${prop.name}]="true"`;
    case "number":
      return `[${prop.name}]="${prop.value.text}"`;
    case "text":
      return isPlainAngularAttribute(prop.value.text)
        ? `${prop.attribute}="${prop.value.text}"`
        : `[attr.${prop.attribute}]="${htmlAttributeValue(jsStringLiteral(prop.value.text, "'"))}"`;
  }
}

/** The one place that says what an Angular template writes for a node of the default slot. */
function writeSlot(node: SlotNode): string {
  // Plain text holds nothing HTML would read as markup or as a reference, so it is written as it is.
  return isPlainAngularText(node.text) && !hasEdgeOrRepeatedSpace(node.text)
    ? node.text
    : `{{ ${jsStringLiteral(node.text, "'", INTERPOLATED)} }}`;
}

const ANGULAR_NOTES = [
  "Angular rejects an element it does not know, and the bindings on it: CUSTOM_ELEMENTS_SCHEMA in the component (or its module) allows the idg- elements.",
  "[name] binds the element's property, by its camelCase name; text is written as an attribute, which the element reads too.",
  "standalone: true needs Angular 14 or later and is the default from 19, where it may be left out. In a module, list the schema in that module's schemas.",
];
const ANGULAR_EVENT_NOTE =
  "(idgChange) listens for exactly that event name, and $event is the CustomEvent.";

/** The element as an Angular template, and the component that allows it and handles its events. */
export function angularSnippet(state: SandboxState, entry: CatalogueEntry): Snippet {
  const model = snippetModel(state, entry);
  const handlers = model.events.map((event) => ({
    event,
    name: `on${handlerSuffix(event.name)}`,
  }));
  const element = formatElement({
    tag: model.tag,
    attributes: [
      ...model.props.map(writeProp),
      ...handlers.map(({ event, name }) => `(${event.name})="${name}($event)"`),
    ],
    children: model.slot.map(writeSlot).join(""),
    selfClosing: false,
  });
  const methods = handlers.map(
    ({ event, name }) =>
      `  ${name}(event: Event): void {\n` +
      `    console.log(${loggedOf(event) === "event" ? "event" : "(event as CustomEvent).detail"});${detailComment(event)}\n` +
      "  }",
  );
  const component = [
    "// example.component.ts",
    'import { CUSTOM_ELEMENTS_SCHEMA, Component } from "@angular/core";',
    "",
    "@Component({",
    '  selector: "app-example",',
    "  standalone: true,",
    "  schemas: [CUSTOM_ELEMENTS_SCHEMA],",
    '  templateUrl: "./example.component.html",',
    "})",
    methods.length === 0
      ? "export class ExampleComponent {}"
      : `export class ExampleComponent {\n${methods.join("\n\n")}\n}`,
  ].join("\n");
  return {
    code: `<!-- example.component.html -->\n${element}\n\n${component}`,
    notes: handlers.length === 0 ? ANGULAR_NOTES : [...ANGULAR_NOTES, ANGULAR_EVENT_NOTE],
  };
}
