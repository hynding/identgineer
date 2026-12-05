import { LighthouseRunError } from "./summary.ts";

/** How many times a measurement is tried before it is given up. */
export const ATTEMPTS = 3;

/**
 * The errors Lighthouse reports when the browser did not record the load, which says nothing of the
 * page: the trace had no navigation start. It happens once in some hundreds of runs. Any other
 * error, one that a page could cause (it could not be loaded, it painted nothing) included, is the
 * page's result and ends the measurement.
 */
const TRANSIENT_CODES: ReadonlySet<string> = new Set(["NO_NAVSTART"]);

/**
 * Makes a measurement again when the browser failed to record it, up to `ATTEMPTS` times, saying
 * so each time. A measurement that was made is never repeated for its result: a score under a
 * budget fails.
 */
export async function retryTransient<T>(
  attempt: () => Promise<T>,
  onRetry: (error: LighthouseRunError) => void,
): Promise<T> {
  for (let tried = 1; ; tried += 1) {
    try {
      return await attempt();
    } catch (error) {
      if (
        !(error instanceof LighthouseRunError) ||
        !TRANSIENT_CODES.has(error.code) ||
        tried >= ATTEMPTS
      ) {
        throw error;
      }
      onRetry(error);
    }
  }
}
