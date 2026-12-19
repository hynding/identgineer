/** A module loaded on first use. */
export const lazyModule =
  <M>(load: () => Promise<M>): (() => Promise<M>) =>
  () =>
    load();
