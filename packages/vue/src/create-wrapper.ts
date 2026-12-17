import {
  cloneVNode,
  Comment,
  defineComponent,
  Fragment,
  h,
  nextTick,
  normalizeClass,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  ref,
  Text,
  watchPostEffect,
  type AllowedComponentProps,
  type ComponentPublicInstance,
  type HTMLAttributes,
  type VNode,
  type VNodeProps,
} from "vue";

/** The props of an element's JSX interface, which `exactOptionalPropertyTypes` would not let a caller leave `undefined`. */
type Loosened<Own> = { [Name in keyof Own]?: Own[Name] | undefined };

export type EventHandlerName<Own> = Extract<keyof Own, `on${Capitalize<string>}`>;
export type PropertyName<Own> = Exclude<Extract<keyof Own, string>, EventHandlerName<Own>>;

/** The event a handler prop listens for: `onIdgChange` is `idgChange`. */
type EventName<Handler> = Handler extends `on${infer Rest}` ? Uncapitalize<Rest> : never;

/** What each event of an element passes to its listeners, by the event's name. */
type EventArguments<Own> = {
  [Handler in EventHandlerName<Own> as EventName<Handler>]: NonNullable<Own[Handler]> extends (
    ...args: infer Received
  ) => unknown
    ? Received
    : never;
};

/**
 * What a model adds: `modelValue` and the update that `v-model` listens for, and the same pair under
 * the property's own name, for `v-model:value`. An element that has no model adds nothing.
 */
type ModelProps<Own, Model extends PropertyName<Own>> = [Model] extends [never]
  ? unknown
  : {
      // `v-model.number` on a text control hands the model a number, which Volar checks as this prop.
      modelValue?:
        Own[Model] | (NonNullable<Own[Model]> extends string ? number : never) | undefined;
      "onUpdate:modelValue"?: ((value: NonNullable<Own[Model]>) => void) | undefined;
      /** What `v-model.trim`, `.number` and `.lazy` give the component (`v-model:value.trim` gives `valueModifiers`). */
      modelModifiers?: ModelModifiers | undefined;
    } & Partial<
      Record<`onUpdate:${Model}`, ((value: NonNullable<Own[Model]>) => void) | undefined>
    > &
      Partial<Record<`${Model}Modifiers`, ModelModifiers | undefined>>;

type ModelModifiers = Readonly<Record<string, boolean | undefined>>;

type ModelArguments<Own, Model extends PropertyName<Own>> = [Model] extends [never]
  ? unknown
  : { "update:modelValue": [value: NonNullable<Own[Model]>] } & Record<
      `update:${Model}`,
      [value: NonNullable<Own[Model]>]
    >;

/**
 * The props of a wrapper: what the element declares (properties and `on…` handler props, typed by
 * `JSX.<Element>` of @identgineer/components), the model, the attributes of any element (`id`,
 * `aria-*`, `data-*`, `slot`, `class`, `style`, Vue's own event props), and what the element declares
 * itself leaves out the attribute of the same name.
 */
export type WrapperProps<Own, Model extends PropertyName<Own> = never> = Loosened<Own> &
  Omit<HTMLAttributes, keyof Own> &
  VNodeProps &
  AllowedComponentProps &
  ModelProps<Own, Model> &
  // The template compiler of Volar camelises `data-test` to `dataTest` when it checks a prop, so
  // both spellings are accepted; Vue itself puts `data-test` on the element.
  Partial<
    Record<`data-${string}` | `data${Capitalize<string>}`, string | number | boolean | undefined>
  >;

type Arguments<Own, Model extends PropertyName<Own>> = EventArguments<Own> &
  ModelArguments<Own, Model>;

type Overloads<Received> = {
  [Name in keyof Received & string]: (
    event: Name,
    ...args: Received[Name] extends readonly unknown[] ? Received[Name] : []
  ) => void;
};

type Intersection<Union> = (Union extends unknown ? (member: Union) => void : never) extends (
  member: infer Both,
) => void
  ? Both
  : never;

/**
 * `emit`, as the template and `$emit` see it: one overload for each event, with the arguments its
 * listener receives, which is the form that Vue's own types and Volar read the event names from.
 */
export type WrapperEmit<Own, Model extends PropertyName<Own> = never> = [
  keyof Arguments<Own, Model>,
] extends [never]
  ? (event: never) => void
  : Intersection<Overloads<Arguments<Own, Model>>[keyof Arguments<Own, Model> & string]>;

/** What a wrapper's slots are: the default one, and the element's named ones, whose names are not checked. */
export type WrapperSlots = Readonly<Record<string, (() => VNode[]) | undefined>>;

/**
 * What a wrapper is: a component with the props of its element, its events as emits, its slots, and
 * a ref whose `$el` is the element, typed as the element (`HTMLIdgInputElement`).
 */
export type WrapperComponent<
  Element extends object,
  Own extends object,
  Model extends PropertyName<Own> = never,
> = new () => Omit<ComponentPublicInstance, "$el" | "$props" | "$emit" | "$slots"> & {
  $el: Element;
  $props: WrapperProps<Own, Model>;
  $emit: WrapperEmit<Own, Model>;
  $slots: WrapperSlots;
};

export interface ModelDefinition<Model extends string> {
  /** The property `v-model` is: `value`, `checked`. */
  readonly property: Model;
  /** The event that reports a new one, in the member of its `detail` that has the property's name. */
  readonly event: string;
}

export interface WrapperDefinition<Own, Model extends PropertyName<Own> = never> {
  /** The component's name, for tools: `IdgInput`. */
  readonly name: string;
  readonly tag: string;
  /** The element's `defineCustomElement`: it registers the element and those it uses. */
  readonly define: () => void;
  /** Props that are set on the element as properties. Every other prop is an attribute of the host. */
  readonly properties: readonly PropertyName<Own>[];
  /** The properties whose type is boolean: a bare attribute in a template (`<idg-x disabled>`) is `true` for them. */
  readonly booleanProperties?: readonly PropertyName<Own>[];
  /**
   * Props that are set on the element as attributes, though its JSX interface has them: `form`, and
   * `name` of the button. The element has no property for them that would do the same (`el.form` is
   * the form it is in), so they are written as attributes.
   */
  readonly attributes?: readonly PropertyName<Own>[];
  /** The event each `on…` prop listens for. */
  readonly events: Readonly<Record<EventHandlerName<Own>, string>>;
  readonly model?: ModelDefinition<Model>;
}

const MODEL_VALUE = "modelValue";
const MODEL_MODIFIERS = "modelModifiers";

/** What Vue's `v-model` modifiers on a component arrive as: `{ trim: true }`. */
interface Modifiers {
  readonly trim?: unknown;
  readonly number?: unknown;
  readonly lazy?: unknown;
}

/** Vue's `.number`: the leading number of the text, or the text if there is none. */
function looseToNumber(text: string): string | number {
  const parsed = Number.parseFloat(text);
  return Number.isNaN(parsed) ? text : parsed;
}

/**
 * Whether a text control's text already stands for the model's value under the modifiers: Vue's own
 * `v-model` on an input leaves the text alone then, so the user's spaces and the `.` of `1.` stay.
 */
function standsFor(text: string, wanted: unknown, modifiers: Modifiers): boolean {
  if (modifiers.number === true) return Object.is(looseToNumber(text), wanted);
  if (modifiers.trim === true) return text.trim() === wanted;
  return text === wanted;
}

function classTokens(value: unknown): string[] {
  return normalizeClass(value).split(/\s+/).filter(Boolean);
}

/** An attribute's text: nothing for a value that is absent, `false` or not text; a boolean attribute's `true` is empty. */
function attributeText(value: unknown): string | undefined {
  if (value === true) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

/** What a slot renders, as a list of the elements and text that a parent wrote. */
function contentOf(children: unknown): unknown[] {
  if (Array.isArray(children)) return children.flatMap(contentOf);
  if (children === null || children === undefined || typeof children === "boolean") return [];
  return [children];
}

function isVNode(value: unknown): value is VNode {
  return typeof value === "object" && value !== null && "__v_isVNode" in value;
}

/**
 * Puts what a named slot renders in the element's slot of that name. An element's slot is chosen by
 * the `slot` attribute of a child, which a Vue slot has no place to write, so it is written on each
 * element that the slot renders (reaching into the fragments a `v-for` makes), and text, which has
 * none, is wrapped in a span.
 */
function assignToSlot(content: readonly VNode[], name: string): VNode[] {
  return contentOf(content).flatMap((child): VNode[] => {
    if (!isVNode(child)) return [h("span", { slot: name }, String(child))];
    if (child.type === Comment) return [child];
    if (child.type === Fragment)
      return assignToSlot(contentOf(child.children).filter(isVNodeOrText), name);
    if (child.type === Text) {
      return [h("span", { slot: name }, typeof child.children === "string" ? child.children : "")];
    }
    return [cloneVNode(child, { slot: name })];
  });
}

function isVNodeOrText(value: unknown): value is VNode {
  return isVNode(value) || typeof value === "string" || typeof value === "number";
}

/**
 * A Vue component for one custom element. The element is defined when the wrapper is made, so a
 * bundler that drops an unused wrapper drops the element with it; on a server there is no registry
 * and nothing is defined.
 *
 * Properties are set on the element as properties, so a boolean, an object or the string `"false"`
 * arrives as itself, which an attribute could not carry. A property is written when its prop
 * changes, and when an event has passed and the parent did not take what the element reported, so
 * the prop is the truth. A prop that is no longer given puts the element's own default back.
 */
export function createWrapper<
  Element extends object,
  Own extends object,
  Model extends PropertyName<Own> = never,
>(definition: WrapperDefinition<Own, Model>): WrapperComponent<Element, Own, Model> {
  const { name, tag, define, model } = definition;
  const properties: readonly string[] = definition.properties;
  const booleans: ReadonlySet<string> = new Set(definition.booleanProperties);
  const attributeNames: readonly string[] = definition.attributes ?? [];
  const events: Readonly<Record<string, string>> = definition.events;
  const eventNames = [...new Set(Object.values(events))];
  if (typeof customElements !== "undefined") define();

  // A Boolean prop that is absent would be `false` for Vue, which would write it to the element;
  // an explicit `default: undefined` keeps it absent, and a bare attribute (`""`) still reads as true.
  const declared = (flag: boolean) => ({ type: flag ? Boolean : null, default: undefined });
  const props = Object.fromEntries([
    ...properties.map((property) => [property, declared(booleans.has(property))] as const),
    ...attributeNames.map((attribute) => [attribute, declared(false)] as const),
    ...(model === undefined
      ? []
      : [
          [MODEL_VALUE, declared(false)] as const,
          // Declared so that they are props and not attributes of the element, as Vue's own are.
          [MODEL_MODIFIERS, declared(false)] as const,
          [`${model.property}Modifiers`, declared(false)] as const,
        ]),
  ]);
  const emits = [
    ...eventNames,
    ...(model === undefined ? [] : [`update:${MODEL_VALUE}`, `update:${model.property}`]),
  ];

  return defineComponent({
    name,
    inheritAttrs: false,
    props,
    emits,
    setup(received, { attrs, slots, emit }) {
      const given: Readonly<Record<string, unknown>> = received;
      const host = ref<HTMLElement | null>(null);
      const applied = new Map<string, unknown>();
      const lastModel = new Map<string, unknown>();
      const writtenAttributes = new Set<string>();
      let classes: string[] = [];
      let wantedClasses: string[] = [];
      let listeners: (readonly [string, (event: Event) => void])[] = [];

      /** The value a prop asks for: its own, or the model's for the property that is the model. */
      const wanted = (property: string): unknown =>
        given[property] !== undefined || model?.property !== property
          ? given[property]
          : given[MODEL_VALUE];

      /** The modifiers of `v-model` and of `v-model:<property>`, together. */
      const modifiers = (): Modifiers => {
        const named = model === undefined ? undefined : given[`${model.property}Modifiers`];
        return {
          ...(given[MODEL_MODIFIERS] as Modifiers | undefined),
          ...(named as Modifiers | undefined),
        };
      };

      function writeProperties(element: HTMLElement): void {
        const target = element as unknown as Record<string, unknown>;
        for (const property of properties) {
          const value = wanted(property);
          if (value === undefined) continue;
          if (!applied.has(property)) applied.set(property, target[property]);
          const current = target[property];
          // A text control keeps what the user typed when the model holds what that stands for
          // (trimmed, or as a number), and a number the parent sets is the text of it.
          if (property === model?.property && typeof current === "string") {
            // `.lazy`: what is typed and not yet committed stays until the model itself changes.
            const unchanged = lastModel.has(property) && Object.is(lastModel.get(property), value);
            lastModel.set(property, value);
            if (unchanged && modifiers().lazy === true) continue;
            if (standsFor(current, value, modifiers())) continue;
            if (typeof value === "number") {
              if (current !== String(value)) target[property] = String(value);
              continue;
            }
          }
          if (!Object.is(current, value)) target[property] = value;
        }
        for (const [property, original] of applied) {
          if (wanted(property) !== undefined) continue;
          applied.delete(property);
          target[property] = original;
        }
      }

      function writeAttributes(element: HTMLElement): void {
        for (const attribute of attributeNames) {
          const text = attributeText(given[attribute]);
          if (text === undefined) {
            if (writtenAttributes.delete(attribute)) element.removeAttribute(attribute);
          } else {
            writtenAttributes.add(attribute);
            if (element.getAttribute(attribute) !== text) element.setAttribute(attribute, text);
          }
        }
      }

      function writeClasses(element: HTMLElement): void {
        const stale = classes.filter((token) => !wantedClasses.includes(token));
        if (stale.length > 0) element.classList.remove(...stale);
        if (wantedClasses.length > 0) element.classList.add(...wantedClasses);
        classes = wantedClasses;
      }

      // Reads every prop, so that a change to any of them (and the element's arrival) runs it again.
      watchPostEffect(() => {
        const element = host.value;
        if (element === null) return;
        writeProperties(element);
        writeAttributes(element);
      });

      onMounted(() => {
        const element = host.value;
        if (element === null) return;
        writeClasses(element);
        listeners = eventNames.map((event) => {
          const listener = (received: Event): void => {
            // An event of an element inside this one bubbles up to it, and is not this element's.
            if (received.target !== element) return;
            emit(event, received);
            // `.lazy` makes a text control's model follow its commit, not each keystroke.
            const modelEvent =
              model?.event === "idgInput" && modifiers().lazy === true ? "idgChange" : model?.event;
            if (model !== undefined && modelEvent === event) {
              const detail = (received as CustomEvent<Record<string, unknown>>).detail;
              emit(`update:${MODEL_VALUE}`, detail[model.property]);
              emit(`update:${model.property}`, detail[model.property]);
            }
            // `.trim` trims the field itself when the text is committed, as Vue's own `v-model`
            // of an input does on `change`; until then the user's spaces stay.
            if (model?.event === "idgInput" && event === "idgChange" && modifiers().trim === true) {
              const target = element as unknown as Record<string, unknown>;
              const text = target[model.property];
              if (typeof text === "string" && text.trim() !== text) {
                target[model.property] = text.trim();
              }
            }
            // What the parent did with the event has been rendered by then; a prop it did not
            // follow is written back, so that the prop is the truth.
            void nextTick(() => {
              if (host.value !== null) writeProperties(host.value);
            });
          };
          element.addEventListener(event, listener);
          return [event, listener] as const;
        });
      });

      onUpdated(() => {
        if (host.value !== null) writeClasses(host.value);
      });

      onBeforeUnmount(() => {
        const element = host.value;
        if (element !== null) {
          for (const [event, listener] of listeners) element.removeEventListener(event, listener);
        }
        listeners = [];
      });

      let warnedOfBoth = false;
      return () => {
        // Development only: a bundler replaces `process.env.NODE_ENV`, and drops the branch in production.
        if (
          process.env.NODE_ENV !== "production" &&
          !warnedOfBoth &&
          model !== undefined &&
          given[model.property] !== undefined &&
          given[MODEL_VALUE] !== undefined
        ) {
          warnedOfBoth = true;
          console.warn(
            `[${name}] v-model and \`${model.property}\` are both given: the explicit prop wins, and the model is not written.`,
          );
        }
        wantedClasses = classTokens(attrs.class);
        // `class` is written by the wrapper itself (a class the element adds to itself, such as
        // `hydrated`, would be lost when Vue writes the attribute).
        const hostAttributes = Object.fromEntries(
          Object.entries(attrs).filter(([attribute]) => attribute !== "class"),
        );
        const children = Object.keys(slots).flatMap((slotName) => {
          const render = slots[slotName];
          if (render === undefined) return [];
          return slotName === "default" ? render() : assignToSlot(render(), slotName);
        });
        return h(tag, { ...hostAttributes, ref: host }, children);
      };
    },
  }) as unknown as WrapperComponent<Element, Own, Model>;
}
