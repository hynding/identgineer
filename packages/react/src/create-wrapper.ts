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

/** What React gives every host element, less what the element declares itself. */
type HostAttributes<Own> = Omit<
  HTMLAttributes<HTMLElement>,
  keyof Own | "spellCheck" | "autoCapitalize"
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

function assignRef<Element>(ref: Ref<Element> | undefined, node: Element | null): void {
  if (typeof ref === "function") ref(node);
  else if (ref) ref.current = node;
}

/** Splits what a caller passed into what goes to the element as properties, as listeners, and as attributes. */
function splitProps(
  props: Readonly<Record<string, unknown>>,
  properties: ReadonlySet<string>,
  events: Readonly<Record<string, string>>,
) {
  const own: Record<string, unknown> = {};
  const handlers: Record<string, Handler | undefined> = {};
  const attributes: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(props)) {
    if (name === "className") continue;
    if (name in events) handlers[name] = value as Handler | undefined;
    else if (properties.has(name)) own[name] = value;
    else attributes[name] = value;
  }
  return { own, handlers, attributes };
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
  const events: Readonly<Record<string, string>> = definition.events;
  if (typeof customElements !== "undefined") define();

  const Wrapper = forwardRef<Element, Readonly<Record<string, unknown>>>((props, forwardedRef) => {
    const hostRef = useRef<HTMLElement | null>(null);
    const handlersRef = useRef<Record<string, Handler | undefined>>({});
    const applied = useRef(new Map<string, unknown>());
    const classes = useRef<string[]>([]);
    const { own, handlers, attributes } = splitProps(props, properties, events);

    const setHost = useCallback(
      (node: HTMLElement | null) => {
        hostRef.current = node;
        // The element is one of `Element`: the wrapper is made with the type of its element.
        assignRef(forwardedRef, node as unknown as Element | null);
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

    return createElement(tag, { ...attributes, ref: setHost });
  });
  Wrapper.displayName = tag;
  return Wrapper;
}
