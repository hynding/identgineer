/** What the value accessor reads and writes on an element that has a model. */
export interface ControlModel {
  /** The property the model is, which is also the member of the event's `detail` that reports it. */
  readonly property: "value" | "checked";
  /** The event that reports the user's change of it. */
  readonly event: string;
  /** Whether the element has a `disabled` property, which a disabled control sets. */
  readonly disables: boolean;
}
