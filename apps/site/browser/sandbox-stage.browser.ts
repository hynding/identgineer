import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { SANDBOX_LOOK_TAG } from "./parts";
import { measured, openSandbox, recordStageHeights, revealBar, settled } from "./sandbox-page";

// The stage of a preview given a width scrolls sideways inside itself. Its scrollbar is a box of the
// stage's, so it is the one place where the preview's width could move what is below it: the suite
// runs twice, with scrollbars hidden and shown (playwright.config.ts), and holds that it does not.

const TAG = { tag: SANDBOX_LOOK_TAG };
const widthChoice = (page: Page) =>
  page.getByRole("combobox", { name: "Preview width", exact: true });

/** Where the panels under the stage start, in the page's own coordinates, and the stage's height. */
function below(page: Page) {
  return page.evaluate(() => {
    const stage = document.querySelector(".sandbox-stage");
    const panels = document.querySelector(".sandbox-panels")?.getBoundingClientRect();
    return {
      panelsTop: Math.round((panels?.top ?? 0) + window.scrollY),
      stage: stage?.getBoundingClientRect().height ?? 0,
      // The thickness of a scrollbar along the bottom of the stage: none where they are hidden.
      bar: stage === null ? 0 : (stage as HTMLElement).offsetHeight - stage.clientHeight - 2,
    };
  });
}

test(
  "keeps what is under the stage where it is across every width, wider or narrower than the stage",
  TAG,
  async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 900, height: 900 });
    await recordStageHeights(page);
    const frame = await openSandbox(page);
    await revealBar(page);
    await measured(page);
    await settled(page, frame);
    const fit = await below(page);
    await widthChoice(page).selectOption("320");
    await measured(page);
    await settled(page, frame);
    const first = await below(page);
    for (const width of ["390", "768", "1024", "1280"]) {
      await widthChoice(page).selectOption(width);
      await measured(page);
      await settled(page, frame);
      expect(await below(page), `at ${width}`).toEqual(first);
    }
    const field = page.getByRole("textbox", { name: "Preview width in CSS pixels", exact: true });
    await field.fill("2560");
    await field.press("Enter");
    await measured(page);
    await settled(page, frame);
    expect(await below(page)).toEqual(first);
    // From fit to a width the stage gains its scrollbar, and no more than that: what is below moves
    // by the scrollbar's own thickness, once, and by nothing as the width then changes.
    expect(first.panelsTop - fit.panelsTop).toBe(first.stage - fit.stage);
    expect(first.stage - fit.stage).toBe(first.bar);
    await widthChoice(page).selectOption("unset");
    await measured(page);
    await settled(page, frame);
    expect(await below(page)).toEqual(fit);
  },
);
