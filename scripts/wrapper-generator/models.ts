// Which elements have a model (Vue's `v-model`), and which property and event it pairs. A reviewed
// table, not a guess from names: each pair is what the element reports when its user changes it, and
// `checkModels` holds every entry to the components' declarations, so a rename fails the generator,
// not the page. The wrapper generators share it, so they cannot disagree about which controls have one.
import type { ElementDeclaration } from "./read-elements.ts";

export interface ElementModel {
  /** The property the model is, which is also the member of the event's `detail` that reports it. */
  readonly property: "value" | "checked";
  /** The event that reports a new one. */
  readonly event: string;
  /** The type the declarations give that event's `detail`. */
  readonly detail: "ValueDetail" | "CheckedDetail";
}

const VALUE_ON_CHANGE = { property: "value", event: "idgChange", detail: "ValueDetail" } as const;
const CHECKED_ON_CHANGE = {
  property: "checked",
  event: "idgChange",
  detail: "CheckedDetail",
} as const;
// A text control reports each keystroke as idgInput and the committed value as idgChange; a model
// follows the keystrokes, as Vue's own `v-model` of an input and Angular's `ngModel` of one do.
const VALUE_ON_INPUT = { property: "value", event: "idgInput", detail: "ValueDetail" } as const;

export const MODELS: Readonly<Record<string, ElementModel>> = {
  "idg-checkbox": CHECKED_ON_CHANGE,
  "idg-input": VALUE_ON_INPUT,
  "idg-property-picker": VALUE_ON_CHANGE,
  "idg-radio-group": VALUE_ON_CHANGE,
  "idg-select": VALUE_ON_CHANGE,
  "idg-switch": CHECKED_ON_CHANGE,
  "idg-tabs": VALUE_ON_CHANGE,
  "idg-textarea": VALUE_ON_INPUT,
};

/**
 * The elements that look like they have a model: a `value` or `checked` property, and an event that
 * reports a change of it. The table above is exactly these, which a test holds it to, so a component
 * that is added with such a pair is decided on purpose.
 */
export function modelCandidates(elements: readonly ElementDeclaration[]): string[] {
  return elements
    .filter(
      ({ properties, events }) =>
        properties.some((property) => property === "value" || property === "checked") &&
        events.some(({ event }) => event === "idgChange" || event === "idgInput"),
    )
    .map(({ tag }) => tag);
}

/** Throws, naming the element, if an entry of the table is not what the declarations say. */
export function checkModels(
  elements: readonly ElementDeclaration[],
  models: Readonly<Record<string, ElementModel>>,
): void {
  for (const [tag, model] of Object.entries(models)) {
    const element = elements.find((candidate) => candidate.tag === tag);
    if (element === undefined)
      throw new Error(`the model of <${tag}>: the components have no such element`);
    if (!element.properties.includes(model.property)) {
      throw new Error(
        `the model of <${tag}> names the property "${model.property}", which it does not have`,
      );
    }
    const event = element.events.find((candidate) => candidate.event === model.event);
    if (event === undefined) {
      throw new Error(
        `the model of <${tag}> names the event ${model.event}, which it does not dispatch`,
      );
    }
    if (event.detail !== model.detail) {
      throw new Error(
        `the model of <${tag}>: its event ${model.event} reports ${event.detail}, not ${model.detail}`,
      );
    }
  }
}
