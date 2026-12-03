import { describe, expect, it } from "vitest";
import { LighthouseRunError } from "./summary.ts";
import { ATTEMPTS, retryTransient } from "./transient.ts";

/** An attempt that fails with the given errors in turn, then succeeds. */
function attempts(...failures: Error[]) {
  const calls: number[] = [];
  const attempt = () => {
    calls.push(calls.length);
    const failure = failures[calls.length - 1];
    return failure === undefined ? Promise.resolve("measured") : Promise.reject(failure);
  };
  return { attempt, calls };
}

const NO_NAVSTART = new LighthouseRunError("NO_NAVSTART", "Something went wrong with the trace");

describe("a measurement Lighthouse could not make", () => {
  it("is made again when the trace of the load was not recorded, which is a fault of the browser and not of the page, and says so", async () => {
    const { attempt, calls } = attempts(NO_NAVSTART);
    const retried: string[] = [];
    await expect(retryTransient(attempt, (error) => retried.push(error.message))).resolves.toBe(
      "measured",
    );
    expect(calls).toHaveLength(2);
    expect(retried).toEqual([
      "Lighthouse failed with NO_NAVSTART: Something went wrong with the trace",
    ]);
  });

  it("is given up after three attempts, with the last error", async () => {
    expect(ATTEMPTS).toBe(3);
    const { attempt, calls } = attempts(NO_NAVSTART, NO_NAVSTART, NO_NAVSTART, NO_NAVSTART);
    await expect(retryTransient(attempt, () => undefined)).rejects.toBe(NO_NAVSTART);
    expect(calls).toHaveLength(3);
  });

  it("is not made again when the page could not be loaded: that is the page's result", async () => {
    const refused = new LighthouseRunError("ERRORED_DOCUMENT_REQUEST", "Status code: 500");
    const { attempt, calls } = attempts(refused);
    await expect(retryTransient(attempt, () => undefined)).rejects.toBe(refused);
    expect(calls).toHaveLength(1);
  });

  it("is not made again for an error that is not Lighthouse's report of a failed run", async () => {
    const timeout = new Error("Lighthouse took more than 180 s on http://127.0.0.1/");
    const { attempt, calls } = attempts(timeout);
    await expect(retryTransient(attempt, () => undefined)).rejects.toBe(timeout);
    expect(calls).toHaveLength(1);
  });
});
