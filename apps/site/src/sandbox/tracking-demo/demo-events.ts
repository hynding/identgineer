import type { EventDeclaration } from "@identgineer/tracking";
import type { IngestPolicy } from "../mock-collector/normalise.ts";

/** Every event the demo's page may record, with the type of each property: the tracker drops the rest. */
export const DEMO_EVENTS = {
  plan_selected: { properties: { plan: "string" } },
  newsletter_joined: { properties: {} },
  checkout_started: { properties: { items: "number", express: "boolean" } },
} as const satisfies Readonly<Record<string, EventDeclaration>>;

/** What the collector keeps: the declared events with their properties' keys, as a property's settings would list them. */
export const DEMO_POLICY: IngestPolicy = {
  allowedEvents: new Map(
    Object.entries(DEMO_EVENTS).map(([name, declaration]) => [
      name,
      new Set(Object.keys(declaration.properties)),
    ]),
  ),
};

interface ActionBase {
  readonly id: string;
  readonly label: string;
}

export interface EventAction extends ActionBase {
  readonly kind: "event";
  readonly name: string;
  readonly properties?: Readonly<Record<string, unknown>>;
}

export interface PageAction extends ActionBase {
  readonly kind: "page";
  /** The path the page view is recorded for, in place of the demo page's own. */
  readonly path: string;
}

export type DemoAction = EventAction | PageAction;

/** The buttons of the demo, in the order the page draws them. */
export const DEMO_ACTIONS: readonly DemoAction[] = [
  {
    id: "plan",
    label: "Choose the Pro plan",
    kind: "event",
    name: "plan_selected",
    properties: { plan: "pro" },
  },
  { id: "newsletter", label: "Join the newsletter", kind: "event", name: "newsletter_joined" },
  {
    id: "checkout",
    label: "Start checkout",
    kind: "event",
    name: "checkout_started",
    properties: { items: 3, express: false },
  },
  { id: "pricing", label: "View the pricing page", kind: "page", path: "/pricing/" },
  {
    id: "undeclared",
    label: "Record an event that was never declared",
    kind: "event",
    name: "gift_card_viewed",
  },
  {
    id: "disallowed",
    label: "Record a plan with an email address",
    kind: "event",
    name: "plan_selected",
    properties: { plan: "pro", email: "visitor@example.test" },
  },
];
