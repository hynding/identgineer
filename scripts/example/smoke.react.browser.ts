import { defineSharedSmoke, test } from "./shared-smoke.ts";
import { expect } from "@playwright/test";

defineSharedSmoke("react");

// React reports a hydration mismatch in a development build only, so this is the one that has the page
// (dist/dev, built beside the production build). Any warning fails the test, like every other.
test("hydrating server markup raises no warning, and ends with the props set", async ({ page }) => {
  await page.goto("/dev/hydrate.html");
  await expect(page.locator("idg-input#h-input.hydrated")).toHaveCount(1);
  await expect(page).toHaveTitle(/server markup in place/);
  await expect(page.locator("#h-input")).toHaveJSProperty("value", "Ada");
  await expect(page.locator("#h-input")).toHaveJSProperty("spellcheck", "false");
  await expect(page.locator("#h-input input")).toHaveAttribute("spellcheck", "false");
  await expect(page.locator("#h-check")).toHaveJSProperty("checked", false);
  await expect(page.locator("#h-button")).toHaveJSProperty("disabled", false);
  await expect(page.locator("#h-input")).toHaveClass(/wide/);
});
