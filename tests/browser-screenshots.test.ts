import { globSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnScreenshot } from "../packages/components/browser/drawn-screenshot.ts";

const ROOT = resolve(import.meta.dirname, "..");
const HELPER = "drawn-screenshot.ts";

const BROWSER_FILES = globSync("{apps,packages}/*/browser/**/*.ts", { cwd: ROOT }).sort();

// Chromium fails a screenshot of a page it has not drawn since it was loaded or resized ("Unable to
// capture screenshot"), which only a loaded runner is slow enough to show.
describe("the browser suites' screenshots", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("are all taken by the helper that waits for the page to be drawn", () => {
    expect(BROWSER_FILES.some((file) => file.endsWith("hydration.browser.ts"))).toBe(true);
    const direct = BROWSER_FILES.filter((file) => basename(file) !== HELPER).flatMap((file) =>
      readFileSync(resolve(ROOT, file), "utf8")
        .split("\n")
        .flatMap((line, index) =>
          /\.screenshot\(|toHaveScreenshot\(|captureScreenshot/.test(line)
            ? [`${file}:${String(index + 1)}`]
            : [],
        ),
    );
    expect(direct).toEqual([]);
  });

  it("are taken once a second animation frame has begun, with the options they were asked with", async () => {
    const events: string[] = [];
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      events.push("frame asked for");
      frames.push(callback);
    });
    const target = {
      evaluate: async (work: () => Promise<void>) => work(),
      screenshot: async (options: unknown) => {
        events.push(`screenshot ${JSON.stringify(options)}`);
        return Promise.resolve(Buffer.from("drawn"));
      },
    };
    const shot = drawnScreenshot(target, { fullPage: true });
    const settled = () => new Promise((done) => setTimeout(done, 0));
    await settled();
    expect(events).toEqual(["frame asked for"]);
    frames.shift()?.();
    await settled();
    expect(events).toEqual(["frame asked for", "frame asked for"]);
    frames.shift()?.();
    expect((await shot).toString()).toBe("drawn");
    expect(events.at(-1)).toBe('screenshot {"fullPage":true}');
    expect(events).toHaveLength(3);
  });
});
