import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { SANDBOX_LOOK_TAG } from "./parts";
import { openSandbox } from "./sandbox-page";

// The variation bar is small above the preview: two rows where the window is wide, and where it is
// not a native disclosure, closed, whose summary says the look in words. How much it adds above the
// stage is held to the bounds the README states.

const TAG = { tag: SANDBOX_LOOK_TAG };

/** What the bar adds above the stage, in CSS pixels: the stage's top with it, less without it. */
async function addedAboveStage(page: Page): Promise<number> {
  const top = () =>
    page.evaluate(() => {
      const stage = document.querySelector(".sandbox-stage");
      return (stage?.getBoundingClientRect().top ?? 0) + window.scrollY;
    });
  const withBar = await top();
  const hide = (hidden: boolean) =>
    page.evaluate((value) => {
      const element = document.querySelector(".sandbox-bar");
      if (element instanceof HTMLElement) element.hidden = value;
    }, hidden);
  await hide(true);
  const without = await top();
  await hide(false);
  return Math.round(withBar - without);
}

const summary = (page: Page) => page.locator(".sandbox-bar > summary");
const bar = (page: Page) => page.locator("details.sandbox-bar");
const selects = (page: Page) => page.locator(".sandbox-bar idg-select");

/** The bounds, in CSS pixels, that the README states. */
export const BOUNDS = { wideBar: 144, wide: 160, phone: 72 } as const;

test.describe("the variation bar's size above the preview", () => {
  test(
    "adds at most the README's bound where the window is wide, and shows its controls without a summary",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(page);
      await expect(summary(page)).toBeHidden();
      await expect(selects(page)).toHaveCount(6);
      for (const select of await selects(page).all()) await expect(select).toBeVisible();
      await expect(page.getByRole("button", { name: /^Follow the page/ })).toBeVisible();
      const added = await addedAboveStage(page);
      expect(added).toBeGreaterThan(0);
      expect(added).toBeLessThanOrEqual(BOUNDS.wide);
      expect(
        await bar(page).evaluate((element) => element.getBoundingClientRect().height),
      ).toBeLessThanOrEqual(BOUNDS.wideBar);
    },
  );

  test(
    "adds at most the README's bound on a phone, closed, with a summary that says the look in words",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page);
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
      await expect(summary(page)).toBeVisible();
      await expect(summary(page)).toHaveText("Preview look: following the page, Fit");
      await expect(selects(page).first()).toBeHidden();
      const added = await addedAboveStage(page);
      expect(added).toBeGreaterThan(0);
      expect(added).toBeLessThanOrEqual(BOUNDS.phone);
    },
  );

  test(
    "opens and closes with its summary, keeps that apart from the address, and keeps it open across a change",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page);
      const address = new URL(page.url()).hash;
      await summary(page).click();
      await expect(bar(page)).toHaveAttribute("open", "");
      await expect(selects(page).first()).toBeVisible();
      expect(new URL(page.url()).hash).toBe(address);
      await page
        .getByRole("combobox", { name: "Preview theme", exact: true })
        .selectOption("ember");
      await page.getByRole("combobox", { name: "Preview width", exact: true }).selectOption("768");
      await expect(bar(page)).toHaveAttribute("open", "");
      await expect(summary(page)).toHaveText("Preview look: theme Ember, 768 pixels wide");
      await summary(page).click();
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
      expect(new URL(page.url()).hash).toContain("preview.theme=ember");
      expect(new URL(page.url()).hash).not.toContain("open");
    },
  );

  test(
    "says the look of an address in words, and is opened and closed by the keyboard",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(
        page,
        "/sandbox/#v=1&component=idg-button&preview.design=glass&preview.scheme=dark",
      );
      await expect(summary(page)).toHaveText("Preview look: design Glass, scheme Dark");
      await summary(page).focus();
      await page.keyboard.press("Enter");
      await expect(bar(page)).toHaveAttribute("open", "");
      await page.keyboard.press("Space");
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
    },
  );
});
