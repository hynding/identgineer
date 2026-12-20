import { IdentityError } from "./identity-error.ts";

/**
 * A module loaded on first use, and once. A failed load (the page's server unreachable, or the
 * build replaced since the page loaded) rejects with a `network` IdentityError, as the client's
 * methods reject with nothing else, and the next use tries again.
 */
export const lazyModule = <M>(load: () => Promise<M>): (() => Promise<M>) => {
  let loading: Promise<M> | undefined;
  return () => {
    loading ??= load().catch(() => {
      loading = undefined;
      throw new IdentityError("network");
    });
    return loading;
  };
};
