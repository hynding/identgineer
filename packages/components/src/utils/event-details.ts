/** Detail of the events that carry a text-like value. */
export interface ValueDetail {
  value: string;
}

/**
 * What a radio announces when it is chosen. It is declared here and not in the radio's own file:
 * Stencil writes the absolute path of the file that declares an event's type into the docs and the
 * collection, which would put the path of the machine that built the package into the tarball.
 */
export interface RadioSelectDetail {
  value: string;
}

/** Detail of the events that carry an on/off state, with the value the control submits when on. */
export interface CheckedDetail {
  checked: boolean;
  value: string;
}
