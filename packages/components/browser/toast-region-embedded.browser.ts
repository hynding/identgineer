import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";

// A region a page embeds in a box of its own is laid out there; one it lets out is in the top
// layer. A page may change its mind while a toast is showing, and the region follows at once.

async function addRegion(page: Page, embedded: boolean): Promise<void> {
  await page.evaluate((embed) => {
    const region = document.createElement("idg-toast-region");
    region.id = "swap";
    region.embedded = embed;
    const toast = document.createElement("idg-toast");
    toast.setAttribute("heading", "Saved");
    toast.setAttribute("duration", "0");
    region.append(toast);
    document.body.prepend(region);
  }, embedded);
  await hydrated(page);
  await settleFrames(page);
}

function state(page: Page): Promise<{ display: string; popover: boolean; inTopLayer: boolean }> {
  return page.evaluate(() => {
    const region = document
      .querySelector("#swap")
      ?.shadowRoot?.querySelector<HTMLElement>(".region");
    if (!region) throw new Error("no region");
    return {
      display: getComputedStyle(region).display,
      popover: region.hasAttribute("popover"),
      inTopLayer: region.matches(":popover-open"),
    };
  });
}

function embed(page: Page, embedded: boolean): Promise<void> {
  return page.evaluate((embed) => {
    const region = document.querySelector("idg-toast-region");
    if (!region) throw new Error("no region");
    region.embedded = embed;
  }, embedded);
}

test.describe("idg-toast-region embedded at runtime", () => {
  test("a region let out of its box shows its toast in the top layer at once", async ({ page }) => {
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await addRegion(page, true);
    expect(await state(page)).toEqual({ display: "flex", popover: false, inTopLayer: false });
    await embed(page, false);
    await expect
      .poll(() => state(page))
      .toEqual({ display: "flex", popover: true, inTopLayer: true });
  });

  test("a region put into a box lays its toast out there at once", async ({ page }) => {
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await addRegion(page, false);
    expect(await state(page)).toEqual({ display: "flex", popover: true, inTopLayer: true });
    await embed(page, true);
    await expect
      .poll(() => state(page))
      .toEqual({ display: "flex", popover: false, inTopLayer: false });
  });

  test("an embedded region leaves F8 to the page", async ({ page }) => {
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await addRegion(page, true);
    const prevented = await page.evaluate(() => {
      const event = new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true });
      document.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(false);
  });
});
