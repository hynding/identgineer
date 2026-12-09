import type { Catalogue, CatalogueEntry } from "../catalogue.ts";
import type { SandboxState } from "../state.ts";
import { formatElement } from "./format.ts";
import {
  hasEdgeOrRepeatedSpace,
  htmlAttributeValue,
  isPlainAngularAttribute,
  isPlainAngularText,
  codeUnit,
  jsStringLiteral,
} from "./escape.ts";
import { writeChildren, type Dialect } from "./markup.ts";
import {
  WRAPPED_TEXT_NOTE,
  detailComment,
  handlerSuffix,
  loggedOf,
  snippetModel,
  type Snippet,
  type SnippetProp,
} from "./model.ts";

/** Characters of a string inside `{{ }}` that the template could read before the expression does. */
const INTERPOLATED = "{}<>&@";

/**
 * The names Angular's template compiler maps to another property when they are bound: its
 * DomElementSchemaRegistry (`_ATTR_TO_PROP`) turns `[readonly]` into `readOnly`, `[for]` into
 * `htmlFor` and so on, because it reads every binding as a property of a native element. A custom
 * element has no `readOnly`, so such a binding would set nothing; these are written as attributes,
 * which the element reads.
 */
export const ANGULAR_REMAPPED_PROPERTIES: ReadonlySet<string> = new Set([
  "class",
  "for",
  "formaction",
  "innerHtml",
  "readonly",
  "tabindex",
]);

/**
 * Text as a static attribute where Angular takes it as it is, and otherwise as a binding of the
 * attribute to a string literal (`[attr.name]`), which Angular reads as an expression, never as
 * interpolation. A property binding would take the property's name, not the attribute's, and none
 * is made for a name Angular remaps.
 */
function writeProp(prop: SnippetProp): string {
  const remapped = ANGULAR_REMAPPED_PROPERTIES.has(prop.name);
  switch (prop.value.kind) {
    case "flag":
      return remapped ? prop.attribute : `[${prop.name}]="true"`;
    case "number":
      return remapped
        ? `${prop.attribute}="${prop.value.text}"`
        : `[${prop.name}]="${prop.value.text}"`;
    case "text":
      return isPlainAngularAttribute(prop.value.text)
        ? `${prop.attribute}="${prop.value.text}"`
        : `[attr.${prop.attribute}]="${htmlAttributeValue(jsStringLiteral(prop.value.text, "'"))}"`;
  }
}

/**
 * Whitespace Angular's compiler condenses when two or more are in a row, in the text of a template
 * and so inside `{{ }}` too (its WS_CHARS, without the no-break space, which it keeps).
 */
const CONDENSED_RUN = /[ \u1680\u180e\u2000-\u200a\u202f\u205f\u3000\ufeff]{2,}/g;

/** Every space of a run but its first as an escape of the string, which the compiler leaves alone. */
function keepRuns(literal: string): string {
  return literal.replace(CONDENSED_RUN, (run) =>
    run
      .split("")
      .map((space, index) => (index === 0 ? space : codeUnit(space)))
      .join(""),
  );
}

/** Plain text holds nothing HTML would read as markup or as a reference, so it is written as it is. */
function writeText(text: string): string {
  return isPlainAngularText(text) && !hasEdgeOrRepeatedSpace(text)
    ? text
    : `{{ ${keepRuns(jsStringLiteral(text, "'", INTERPOLATED))} }}`;
}

const DIALECT: Dialect = {
  attribute: writeProp,
  text: writeText,
  selfClosing: false,
  blocks: true,
};

const ANGULAR_NOTES = [
  "Angular rejects an element it does not know, and the bindings on it: CUSTOM_ELEMENTS_SCHEMA in the component (or its module) allows the idg- elements.",
  "[name] binds the element's property, by its camelCase name; text is written as an attribute, which the element reads too, and so is a flag or number whose name Angular maps to another property ([readonly] would set readOnly, which the element does not have).",
  "standalone: true needs Angular 14 or later and is the default from 19, where it may be left out. In a module, list the schema in that module's schemas.",
];
const ANGULAR_EVENT_NOTE =
  "(idgChange) listens for exactly that event name, and $event is the CustomEvent.";

/** The element as an Angular template, and the component that allows it and handles its events. */
export function angularSnippet(
  state: SandboxState,
  entry: CatalogueEntry,
  catalogue: Catalogue,
): Snippet {
  const model = snippetModel(state, entry, catalogue);
  const wrapped = model.wrapsText ? [WRAPPED_TEXT_NOTE] : [];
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
    children: writeChildren(model.content, DIALECT),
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
    notes: [...ANGULAR_NOTES, ...(handlers.length === 0 ? [] : [ANGULAR_EVENT_NOTE]), ...wrapped],
  };
}
