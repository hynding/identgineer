import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { SANDBOX_LOOK_TAG } from "./parts";
import { openSandbox } from "./sandbox-page";

// The variation bar follows the preview it changes: two rows where the window is wide, and where it
// is not a native disclosure, closed, whose summary says the look in words. Nothing above the stage
// is its, so the stage starts where it did before the bar, and the bar does not move it.

const TAG = { tag: SANDBOX_LOOK_TAG };

/** The stage's top from the document's, in CSS pixels. */
const stageTop = (page: Page) =>
  page.evaluate(() => {
    const stage = document.querySelector(".sandbox-stage");
    return Math.round((stage?.getBoundingClientRect().top ?? 0) + window.scrollY);
  });

const summary = (page: Page) => page.locator(".sandbox-bar > summary");
const bar = (page: Page) => page.locator("details.sandbox-bar");
const selects = (page: Page) => page.locator(".sandbox-bar idg-select");

/**
 * Where the stage starts with the bar taken out of the page, which is where it started before the
 * bar was: 739px at 1440x900 and 714px at 390x844 in the site's own font, and its place in the
 * font of a machine that has none of it, which these tests do not need to know.
 */
async function stageTopWithoutBar(page: Page): Promise<number> {
  const hide = (hidden: boolean) =>
    page.evaluate((value) => {
      const element = document.querySelector(".sandbox-bar");
      if (element instanceof HTMLElement) element.hidden = value;
    }, hidden);
  await hide(true);
  const top = await stageTop(page);
  await hide(false);
  return top;
}

test.describe("the variation bar below the preview", () => {
  test(
    "leaves the stage where it started at a wide window, and shows its controls without a summary",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(page);
      await expect(summary(page)).toBeHidden();
      await expect(selects(page)).toHaveCount(6);
      for (const select of await selects(page).all()) await expect(select).toBeVisible();
      await expect(page.getByRole("button", { name: /^Follow the page/ })).toBeVisible();
      expect(await stageTop(page)).toBe(await stageTopWithoutBar(page));
      const after = await page.evaluate(() => {
        const stage = document.querySelector(".sandbox-stage")?.getBoundingClientRect();
        const bar = document.querySelector(".sandbox-bar")?.getBoundingClientRect();
        return { stageBottom: stage?.bottom ?? 0, barTop: bar?.top ?? 0 };
      });
      expect(after.barTop).toBeGreaterThanOrEqual(after.stageBottom);
    },
  );

  test(
    "leaves the stage where it started on a phone, closed, with a summary that says the look in words",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page);
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
      await expect(summary(page)).toBeVisible();
      await expect(summary(page)).toHaveText("Preview look: following the page, Fit");
      await expect(selects(page).first()).toBeHidden();
      expect(await stageTop(page)).toBe(await stageTopWithoutBar(page));
    },
  );

  test(
    "does not move the stage when it is opened or closed, or when a look is chosen",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page);
      const top = await stageTopWithoutBar(page);
      await summary(page).click();
      await expect(bar(page)).toHaveAttribute("open", "");
      expect(await stageTop(page)).toBe(top);
      await page
        .getByRole("combobox", { name: "Preview design", exact: true })
        .selectOption("glass");
      await page
        .getByRole("combobox", { name: "Preview layout", exact: true })
        .selectOption({ index: 1 });
      await expect(summary(page)).toContainText("Glass");
      expect(await stageTop(page)).toBe(top);
      await summary(page).click();
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
      expect(await stageTop(page)).toBe(top);
    },
  );

  test(
    "is reached after the preview, and before what followed it, by the keyboard",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(page, "/sandbox/#v=1&component=idg-button&preview.width=600");
      await page.getByRole("region", { name: "Preview stage" }).focus();
      // The preview's own frame may take a stop on the way; the bar is the next control of the page.
      let reached = false;
      for (let press = 0; press < 8 && !reached; press += 1) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(
          () => document.activeElement?.closest(".sandbox-bar") != null,
        );
      }
      expect(reached).toBe(true);
      const order = await page.evaluate(() => {
        const stage = document.querySelector(".sandbox-stage");
        const bar = document.querySelector(".sandbox-bar");
        const properties = document.querySelector("#sandbox-properties");
        const follows = (a: Element | null, b: Element | null) =>
          a !== null &&
          b !== null &&
          Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        return { barAfterStage: follows(stage, bar), propertiesAfterBar: follows(bar, properties) };
      });
      expect(order).toEqual({ barAfterStage: true, propertiesAfterBar: true });
      await expect(page.getByRole("group", { name: "Preview look" })).toHaveCount(1);
    },
  );

  test(
    "keeps a control that has focus in view, and the preview where it was, when the width changes",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(page);
      const width = page.getByRole("combobox", { name: "Preview width", exact: true });
      await width.scrollIntoViewIfNeeded();
      await width.focus();
      await width.selectOption("320");
      await width.selectOption("1280");
      await expect(page.locator(".sandbox-stage")).toHaveClass(/has-width/);
      const place = await width.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, window: innerHeight };
      });
      expect(place.top).toBeGreaterThanOrEqual(0);
      expect(place.bottom).toBeLessThanOrEqual(place.window);
      await expect(width).toBeFocused();
    },
  );

  test("stays open when the window narrows with focus in it", TAG, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openSandbox(page);
    const theme = page.getByRole("combobox", { name: "Preview theme", exact: true });
    await theme.focus();
    await page.setViewportSize({ width: 800, height: 900 });
    await expect(summary(page)).toBeVisible();
    await expect(bar(page)).toHaveAttribute("open", "");
    await expect(theme).toBeFocused();
  });

  test(
    "is not opened by the summary taking focus, and a window that narrows with none in it leaves it closed",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page);
      await summary(page).focus();
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.setViewportSize({ width: 800, height: 900 });
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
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
