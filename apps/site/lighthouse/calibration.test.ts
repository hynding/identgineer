import { describe, expect, it } from "vitest";
import {
  CALIBRATION_LIMIT_MS,
  USUAL_CALIBRATION_RANGE_MS,
  calibrationFiles,
  describeCalibrations,
  disturbed,
  startCalibration,
} from "./calibration.ts";
import type { RunReport } from "./measure.ts";
import { makeReport } from "./report-fixtures.ts";
import { summarise } from "./summary.ts";

describe("the calibration page", () => {
  it("runs twenty scripts of the same fixed work, from its own server only", () => {
    const files = calibrationFiles();
    const page = files["index.html"] ?? "";
    const scripts = [...page.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map(
      (match) => match[1],
    );
    expect(scripts).toEqual(Array.from({ length: 20 }, (_, index) => `/work-${String(index)}.js`));
    const bodies = new Set(scripts.map((script) => files[(script ?? "").slice(1)]));
    expect(bodies.size).toBe(1);
    expect([...bodies][0]).toContain("for (var i = 0; i < 600000; i += 1)");
    expect(page).not.toMatch(/https?:\/\//);
  });

  it("is served and measured as a page is, giving its main-thread work", async () => {
    const asked: string[] = [];
    const calibration = await startCalibration((url) => {
      asked.push(url);
      return Promise.resolve({
        summary: summarise(makeReport({ url, mainThreadMs: 1234 })),
        json: "{}",
        html: "",
      } satisfies RunReport);
    });
    try {
      expect(await calibration.calibrate()).toBe(1234);
      const response = await fetch(asked[0] ?? "");
      expect(await response.text()).toBe(calibrationFiles()["index.html"]);
      const script = await fetch(new URL("/work-19.js", asked[0]));
      expect(script.status).toBe(200);
    } finally {
      await calibration.close();
    }
    expect(asked).toEqual([expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/)]);
    await expect(fetch(asked[0] ?? "")).rejects.toThrow();
  });
});

describe("a measurement the machine disturbed", () => {
  it("is one with a calibration over the limit, or one that is no number", () => {
    expect(USUAL_CALIBRATION_RANGE_MS).toEqual([440, 860]);
    expect(CALIBRATION_LIMIT_MS).toBe(1_100);
    expect(disturbed([860, 1_100, 1_000])).toBe(false);
    expect(disturbed([860, 1_101, 1_000])).toBe(true);
    expect(disturbed([Number.NaN])).toBe(true);
    expect(disturbed([])).toBe(false);
  });

  it("is described by each of its calibrations against the usual and the limit", () => {
    expect(describeCalibrations([903.4, 2450.6])).toBe(
      "the calibration page's main-thread work was 903 2451 ms (usually 440 to 860, at most 1100)",
    );
  });
});
