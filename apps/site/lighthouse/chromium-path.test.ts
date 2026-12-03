import { describe, expect, it } from "vitest";
import { chromiumPath } from "./chromium-path.ts";

describe("the browser Lighthouse drives", () => {
  const playwright = () => "/cache/playwright/chrome";

  it("is the one the environment names, before any other", () => {
    expect(
      chromiumPath({
        env: { IDG_CHROMIUM_PATH: "/custom/chrome" },
        exists: () => true,
        playwrightPath: playwright,
      }),
    ).toBe("/custom/chrome");
  });

  it("is the preinstalled Chromium when there is one", () => {
    expect(
      chromiumPath({
        env: {},
        exists: (path) => path === "/opt/pw-browsers/chromium",
        playwrightPath: playwright,
      }),
    ).toBe("/opt/pw-browsers/chromium");
  });

  it("is the one Playwright installed otherwise, so nothing else is downloaded", () => {
    expect(
      chromiumPath({
        env: {},
        exists: (path) => path === "/cache/playwright/chrome",
        playwrightPath: playwright,
      }),
    ).toBe("/cache/playwright/chrome");
  });

  it("is refused when the path Playwright names has no browser", () => {
    expect(() =>
      chromiumPath({ env: {}, exists: () => false, playwrightPath: playwright }),
    ).toThrow(
      "No Chromium: set IDG_CHROMIUM_PATH, or install Playwright's with `playwright install chromium`",
    );
  });

  it("is refused when Playwright has none to name", () => {
    expect(() =>
      chromiumPath({
        env: {},
        exists: () => false,
        playwrightPath: () => {
          throw new Error("Executable doesn't exist");
        },
      }),
    ).toThrow(
      "No Chromium: set IDG_CHROMIUM_PATH, or install Playwright's with `playwright install chromium`",
    );
  });
});
