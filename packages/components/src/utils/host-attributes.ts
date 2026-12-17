/** Attributes to write on a host: a string sets one, `undefined` removes it. */
export type HostAttributes = Readonly<Record<string, string | undefined>>;

/**
 * Writes state attributes on a component's own host. Stencil's first render on the client keeps
 * every host attribute that is already there and names no property of the element (`aria-*`,
 * `tabindex`), so the state a server wrote into the page would outlast a different state chosen as
 * the page loads. Written after each render, the host says what the component drew.
 */
export function writeHostAttributes(host: Element, attributes: HostAttributes): void {
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined) {
      if (host.hasAttribute(name)) host.removeAttribute(name);
    } else if (host.getAttribute(name) !== value) {
      host.setAttribute(name, value);
    }
  }
}
