export interface Notifier {
  /** Calls the listener at each notice; returns the function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
  readonly notify: () => void;
}

/** The listeners of a mock, which hear that something changed and read what they want themselves. */
export const createNotifier = (): Notifier => {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify: () => {
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // A listener's fault is its own: the mock and the other listeners go on.
        }
      }
    },
  };
};
