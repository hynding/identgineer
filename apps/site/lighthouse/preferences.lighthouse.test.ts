import { chromium } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { chromiumPath } from "./chromium-path.ts";
import { launchChromium } from "./measure.ts";

describe("the Chromium a page is measured in", () => {
  it("is started with the error pages' network probes off, as its own preferences say", async () => {
    const chrome = await launchChromium(chromiumPath());
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${String(chrome.port)}`);
      try {
        const context = browser.contexts()[0] ?? (await browser.newContext());
        const page = await context.newPage();
        await page.goto("chrome://prefs-internals");
        const preferences = JSON.parse(await page.locator("body").innerText()) as {
          alternate_error_pages?: { enabled?: { value?: unknown } };
        };
        expect(preferences.alternate_error_pages?.enabled?.value).toBe(false);
      } finally {
        await browser.close();
      }
    } finally {
      chrome.kill();
    }
  });
});
