import type { Page } from "@playwright/test";
import { UX_MODES, applyAxes } from "./axes";
import { buildBrandColumn, openBrandExport } from "./brand-page";
import { openConsent } from "./consent-page";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./text-size";

// A visitor raises the browser's text size to read more easily. Under a 14rem window the labels
// and headings that would not fit a narrow column are held to a share of it, and that share shrinks
// as the text grows: at 320px with the text at 300% and at 450% (Chrome's largest), each is still
// no smaller than it is at the browser's own size, in every UX mode, and the box scrolls instead.

/** Each label's and heading's font size in px, by a name that says where it is. */
type Sizes = Record<string, number>;

/** The font sizes of the consent preferences' heading and buttons, in the dialog or in the page. */
function consentSizes(page: Page): Promise<Sizes> {
  return page.evaluate(() => {
    const sizes: Record<string, number> = {};
    const size = (element: Element | null | undefined) =>
      element ? Number.parseFloat(getComputedStyle(element).fontSize) : Number.NaN;
    for (const id of ["prefs", "prefs-dialog"]) {
      const root = document.getElementById(id)?.shadowRoot;
      const dialogRoot = root?.querySelector("idg-dialog")?.shadowRoot;
      sizes[`${id} heading`] = size((dialogRoot ?? root)?.querySelector(".heading"));
      for (const button of root?.querySelectorAll("idg-button") ?? []) {
        if (button.getClientRects().length === 0) continue;
        sizes[`${id} button ${button.className}`] = size(
          button.shadowRoot?.querySelector('[part~="control"]'),
        );
      }
    }
    return sizes;
  });
}

/** The font sizes of the brand column's titles, labels and headings. */
function brandSizes(page: Page): Promise<Sizes> {
  return page.evaluate(() => {
    const sizes: Record<string, number> = {};
    const size = (element: Element | null | undefined) =>
      element ? Number.parseFloat(getComputedStyle(element).fontSize) : Number.NaN;
    const exported = document.querySelector("idg-brand-export")?.shadowRoot;
    sizes["export title"] = size(exported?.querySelector(".title"));
    for (const [index, button] of [...(exported?.querySelectorAll("idg-button") ?? [])].entries()) {
      sizes[`export button ${String(index)}`] = size(
        button.shadowRoot?.querySelector('[part~="control"]'),
      );
    }
    const swatches = document.querySelector("idg-brand-swatches")?.shadowRoot;
    sizes["swatches scheme title"] = size(swatches?.querySelector(".scheme-title"));
    sizes["logo wordmark"] = size(
      document.querySelector("idg-brand-logo")?.shadowRoot?.querySelector(".wordmark"),
    );
    sizes["card heading"] = size(
      document.querySelector("idg-card")?.shadowRoot?.querySelector(".heading"),
    );
    sizes["alert title"] = size(document.querySelector("idg-alert [slot=title]"));
    return sizes;
  });
}

/** The names whose size at `percent` is smaller than at 100%, with both sizes. */
function shrunk(base: Sizes, larger: Sizes, percent: number): string[] {
  return Object.entries(base)
    .filter(([name, size]) => !((larger[name] ?? Number.NaN) >= size - 0.05))
    .map(
      ([name, size]) =>
        `${name}: ${String(larger[name])}px at ${String(percent)}%, ${String(size)}px at 100%`,
    );
}

async function sweep(page: Page, read: () => Promise<Sizes>): Promise<string[]> {
  const found: string[] = [];
  for (const ux of UX_MODES) {
    await applyAxes(page, { ux });
    await setBrowserTextSize(page, 100);
    const base = await read();
    for (const percent of [300, 450]) {
      await setBrowserTextSize(page, percent);
      for (const line of shrunk(base, await read(), percent)) found.push(`${ux}: ${line}`);
    }
  }
  return found;
}

test("the consent preferences' heading and button labels at 320px are no smaller with the text at 300% and 450% than at 100%, in every UX mode", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 640 });
  await openConsent(page, { query: "?granted" });
  await page.evaluate(async () => {
    await (document.getElementById("prefs-dialog") as HTMLIdgConsentPreferencesElement).open();
  });
  await expect(page.locator("#prefs-dialog").locator("idg-dialog dialog")).toBeVisible();
  const found = await sweep(page, () => consentSizes(page));
  // The question before an erase, with its own buttons.
  await page.locator("#prefs-dialog").locator("idg-button.erase button").click();
  await expect(page.locator("#prefs-dialog").locator(".confirm")).toBeVisible();
  found.push(...(await sweep(page, () => consentSizes(page))));
  expect(found).toEqual([]);
});

test("the brand export, swatches and wordmark, a card's heading and an alert's title at 320px are no smaller with the text at 300% and 450% than at 100%, in every UX mode", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 800 });
  await openBrandExport(page);
  await buildBrandColumn(page);
  expect(await sweep(page, () => brandSizes(page))).toEqual([]);
});
