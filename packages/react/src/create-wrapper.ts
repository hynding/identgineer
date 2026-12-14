import {
  createElement,
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ForwardRefExoticComponent,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  type RefAttributes,
} from "react";

/** The props of an element's JSX interface, which `exactOptionalPropertyTypes` would not let a caller leave `undefined`. */
type Loosened<Own> = { [Name in keyof Own]?: Own[Name] | undefined };

/**
 * What React gives every host element, less what the element declares itself. `spellCheck` and
 * `autoCapitalize` are React's spelling of two attributes: they are left out only where the element
 * has its own string property of the lower case name (`idg-input`, `idg-textarea`).
 */
type HostAttributes<Own> = Omit<
  HTMLAttributes<HTMLElement>,
  | keyof Own
  | ("spellcheck" extends keyof Own ? "spellCheck" : never)
  | ("autocapitalize" extends keyof Own ? "autoCapitalize" : never)
>;

/**
 * The props of a wrapper: what the element declares (properties and `on…` event props, typed by
 * `JSX.<Element>` of @identgineer/components), the attributes of any element (`id`, `aria-*`,
 * `data-*`, `slot`, `className`, `style`, React's own event props), and children.
 */
export type WrapperProps<Own> = Loosened<Own> &
  HostAttributes<Own> & {
    children?: ReactNode;
  } & Partial<Record<`data-${string}`, string | number | boolean | undefined>>;

export type EventHandlerName<Own> = Extract<keyof Own, `on${Capitalize<string>}`>;
export type PropertyName<Own> = Exclude<Extract<keyof Own, string>, EventHandlerName<Own>>;

/** What a wrapper is: a component with the props of its element and a ref to the element. */
export type WrapperComponent<Element, Props> = ForwardRefExoticComponent<
  Props & RefAttributes<Element>
>;

export interface WrapperDefinition<Own> {
  readonly tag: string;
  /** The element's `defineCustomElement`: it registers the element and those it uses. */
  readonly define: () => void;
  /** Props that are set on the element as properties. Every other prop is an attribute of the host. */
  readonly properties: readonly PropertyName<Own>[];
  /**
   * Props that are set on the element as attributes, though its JSX interface has them: `form`, and
   * `name` of the button. The element has no property for them that would do the same (`el.form` is
   * the form it is in), and React 19 would set that property, so they are written here.
   */
  readonly attributes?: readonly PropertyName<Own>[];
  /** The event each `on…` prop listens for. */
  readonly events: Readonly<Record<EventHandlerName<Own>, string>>;
}

type Handler = (event: Event) => void;

// A layout effect puts a property on the element before the browser paints, but React warns about
// it when it renders on a server, where no effect runs at all: `useEffect` stands in there.
const useBeforePaint = typeof document === "undefined" ? useEffect : useLayoutEffect;

function classTokens(className: unknown): string[] {
  return typeof className === "string" ? className.split(/\s+/).filter(Boolean) : [];
}

/** An attribute's text: nothing for a value that is absent, `false` or not text; a boolean attribute's `true` is empty. */
function attributeText(value: unknown): string | undefined {
  if (value === true) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

/** Hands the element to a ref, and returns the cleanup a callback ref returned, as React 19 allows. */
function assignRef<Element>(
  ref: Ref<Element> | undefined,
  node: Element | null,
): (() => void) | undefined {
  if (typeof ref === "function") {
    const returned: unknown = ref(node);
    return typeof returned === "function" ? (returned as () => void) : undefined;
  }
  if (ref) ref.current = node;
  return undefined;
}

/** Splits what a caller passed into what goes to the element as properties, as listeners, and as attributes. */
function splitProps(
  props: Readonly<Record<string, unknown>>,
  properties: ReadonlySet<string>,
  attributeNames: ReadonlySet<string>,
  events: Readonly<Record<string, string>>,
) {
  const own: Record<string, unknown> = {};
  const handlers: Record<string, Handler | undefined> = {};
  const attributes: Record<string, unknown> = {};
  const written: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(props)) {
    if (name === "className") continue;
    if (name in events) handlers[name] = value as Handler | undefined;
    else if (properties.has(name)) own[name] = value;
    else if (attributeNames.has(name)) written[name] = value;
    else attributes[name] = value;
  }
  return { own, handlers, attributes, written };
}

/**
 * A React component for one custom element. The element is defined when the wrapper is made, so a
 * bundler that drops an unused wrapper drops the element with it; on a server there is no registry
 * and nothing is defined.
 *
 * Properties are set on the element as properties, so a boolean, an object or the string `"false"`
 * arrives as itself, which an attribute could not carry. A property is written only when the element
 * does not already hold the value, so the prop is the truth: a value the element changed itself is
 * written back by the next render. A prop that is no longer given puts the element's own default back.
 */
export function createWrapper<Element extends object, Own extends object>(
  definition: WrapperDefinition<Own>,
): WrapperComponent<Element, WrapperProps<Own>> {
  const { tag, define } = definition;
  const properties: ReadonlySet<string> = new Set(definition.properties);
  const attributeNames: ReadonlySet<string> = new Set(definition.attributes);
  const events: Readonly<Record<string, string>> = definition.events;
  if (typeof customElements !== "undefined") define();

  const Wrapper = forwardRef<Element, Readonly<Record<string, unknown>>>((props, forwardedRef) => {
    const hostRef = useRef<HTMLElement | null>(null);
    const handlersRef = useRef<Record<string, Handler | undefined>>({});
    const applied = useRef(new Map<string, unknown>());
    const classes = useRef<string[]>([]);
    const cleanup = useRef<(() => void) | undefined>(undefined);
    const writtenNames = useRef(new Set<string>());
    const { own, handlers, attributes, written } = splitProps(
      props,
      properties,
      attributeNames,
      events,
    );

    const setHost = useCallback(
      (node: HTMLElement | null) => {
        hostRef.current = node;
        // The element is one of `Element`: the wrapper is made with the type of its element.
        const element = node as unknown as Element | null;
        if (element !== null) {
          cleanup.current = assignRef(forwardedRef, element);
        } else if (cleanup.current === undefined) {
          assignRef(forwardedRef, null);
        } else {
          // A callback ref that returned a cleanup (React 19) is done with by calling it, not with null.
          cleanup.current();
          cleanup.current = undefined;
        }
      },
      [forwardedRef],
    );

    useBeforePaint(() => {
      handlersRef.current = handlers;
    });

    useBeforePaint(() => {
      const host = hostRef.current;
      if (host === null) return;
      const element = host as unknown as Record<string, unknown>;
      for (const [name, value] of Object.entries(own)) {
        if (value === undefined) continue;
        if (!applied.current.has(name)) applied.current.set(name, element[name]);
        if (!Object.is(element[name], value)) element[name] = value;
      }
      for (const [name, original] of applied.current) {
        if (own[name] !== undefined) continue;
        applied.current.delete(name);
        element[name] = original;
      }
    });

    useBeforePaint(() => {
      const host = hostRef.current;
      if (host === null) return;
      for (const [name, value] of Object.entries(written)) {
        const text = attributeText(value);
        if (text === undefined) {
          if (writtenNames.current.delete(name)) host.removeAttribute(name);
        } else {
          writtenNames.current.add(name);
          if (host.getAttribute(name) !== text) host.setAttribute(name, text);
        }
      }
      for (const name of writtenNames.current) {
        if (name in written) continue;
        writtenNames.current.delete(name);
        host.removeAttribute(name);
      }
    });

    useBeforePaint(() => {
      const host = hostRef.current;
      if (host === null) return;
      const next = classTokens(props.className);
      const stale = classes.current.filter((token) => !next.includes(token));
      if (stale.length > 0) host.classList.remove(...stale);
      if (next.length > 0) host.classList.add(...next);
      classes.current = next;
    });

    useBeforePaint(() => {
      const host = hostRef.current;
      if (host === null) return;
      const listeners = Object.entries(events).map(([handler, event]) => {
        const listener: Handler = (received) => {
          handlersRef.current[handler]?.(received);
        };
        host.addEventListener(event, listener);
        return [event, listener] as const;
      });
      return () => {
        for (const [event, listener] of listeners) host.removeEventListener(event, listener);
      };
    }, []);

    // The element changes its own host when it starts (classes, attributes) before React compares it
    // with the server's markup: that is no mismatch, and the warning is switched off for this element.
    return createElement(tag, { ...attributes, suppressHydrationWarning: true, ref: setHost });
  });
  Wrapper.displayName = tag;
  return Wrapper;
}
