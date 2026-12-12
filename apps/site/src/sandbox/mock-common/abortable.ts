export const abortError = (): DOMException =>
  new DOMException("The operation was aborted.", "AbortError");

/** Rejects as `fetch` does when the signal aborts while the work is under way. */
export const abortable = <T>(
  work: Promise<T>,
  signal: AbortSignal | null | undefined,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      reject(abortError());
    };
    signal?.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => {
      signal?.removeEventListener("abort", abort);
    });
  });
