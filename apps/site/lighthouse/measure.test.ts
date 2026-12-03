import { describe, expect, it } from "vitest";
import { CHROME_FLAGS, CHROME_PREFERENCES, SETTINGS } from "./measure.ts";

describe("how a page is measured", () => {
  it("is Lighthouse's mobile profile, written out: a phone's screen, a slow 4G connection simulated and a CPU four times slower, asking for gzip", () => {
    expect(SETTINGS).toEqual({
      formFactor: "mobile",
      screenEmulation: {
        mobile: true,
        width: 412,
        height: 823,
        deviceScaleFactor: 1.75,
        disabled: false,
      },
      throttlingMethod: "simulate",
      throttling: {
        rttMs: 150,
        throughputKbps: 1638.4,
        requestLatencyMs: 562.5,
        downloadThroughputKbps: 1474.56,
        uploadThroughputKbps: 675,
        cpuSlowdownMultiplier: 4,
      },
      logLevel: "error",
      ignoreStatusCode: true,
      extraHeaders: { "Accept-Encoding": "gzip" },
    });
  });

  it("is in a Chromium that resolves no name but the local address, uses no proxy, and runs no network probes of its own", () => {
    expect(CHROME_FLAGS).toEqual([
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
      "--no-proxy-server",
    ]);
    expect(CHROME_PREFERENCES).toEqual({ alternate_error_pages: { enabled: false } });
  });
});
