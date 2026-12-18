import type { Page } from "@playwright/test";
import { DESIGNS, UX_MODES, applyAxes } from "./axes";
import { openConsent } from "./consent-page";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./text-size";

// A dialog's heading is its accessible name and is read first, and a button's label is read whole:
// at the narrowest phone, at 100% and with the browser's text at 200%, in every design and UX mode,
// the consent preferences' dialog wraps its heading and its buttons' labels between words, never
// inside one, with the question before an erase drawn as well, and its body never scrolls sideways.

/**
 * The words of a preferences panel's heading (the dialog's, for the modal one) and of its buttons'
 * labels that sit on more than one line.
 */
function brokenWords(page: Page, id = "prefs-dialog"): Promise<string[]> {
  return page.evaluate((panelId) => {
    const panel = document.getElementById(panelId);
    const dialog = panel?.shadowRoot?.querySelector("idg-dialog");
    const heading = (dialog?.shadowRoot ?? panel?.shadowRoot)?.querySelector<HTMLElement>(
      ".heading",
    );
    if (!panel?.shadowRoot || !heading) throw new Error("the preferences panel is not drawn");
    const broken: string[] = [];
    const check = (what: string, root: Node) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const word of (node.textContent ?? "").matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const tops = new Set(
            [...range.getClientRects()]
              .filter((rect) => rect.width > 0)
              .map((rect) => Math.round(rect.top)),
          );
          if (tops.size > 1) broken.push(`${what} "${word[0]}"`);
        }
      }
    };
    check("heading", heading);
    for (const button of panel.shadowRoot.querySelectorAll("idg-button")) {
      if (button.getClientRects().length > 0) check("button", button);
    }
    return broken;
  }, id);
}

async function openPreferences(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const panel = document.getElementById("prefs-dialog") as HTMLIdgConsentPreferencesElement;
    await panel.open();
  });
  const native = page.locator("#prefs-dialog").locator("idg-dialog dialog");
  await expect(native).toBeVisible();
  await expect(page.locator("#prefs-dialog").locator("idg-button.save button")).toBeVisible();
  await native.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
  });
}

async function closePreferences(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await (document.getElementById("prefs-dialog") as HTMLIdgConsentPreferencesElement).close();
  });
  await expect(page.locator("#prefs-dialog").locator("idg-dialog dialog")).toBeHidden();
}

for (const percent of [100, 200]) {
  for (const design of DESIGNS) {
    test(`the consent preferences' dialog keeps its heading's and buttons' words whole at 320px with the text at ${String(percent)}% in ${design}, in every UX mode`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 320, height: 640 });
      await openConsent(page, { query: "?granted" });
      await setBrowserTextSize(page, percent);
      const broken: string[] = [];
      for (const ux of UX_MODES) {
        await applyAxes(page, { design, ux });
        await openPreferences(page);
        for (const word of await brokenWords(page)) broken.push(`${ux}: ${word}`);
        // The question before an erase, with its own two buttons, in the same body.
        await page.locator("#prefs-dialog").locator("idg-button.erase button").click();
        await expect(page.locator("#prefs-dialog").locator(".confirm")).toBeVisible();
        for (const word of await brokenWords(page)) broken.push(`${ux} confirming: ${word}`);
        const sideways = await page
          .locator("#prefs-dialog")
          .locator("idg-dialog .body")
          .evaluate((body) => body.scrollWidth - body.clientWidth);
        if (sideways > 0)
          broken.push(`${ux} confirming: the body scrolls ${String(sideways)}px sideways`);
        await closePreferences(page);
      }
      expect(broken).toEqual([]);
    });
  }
}

// The panel drawn in the page, not in a dialog, likewise at 100%. (With the text at 200% a 320px
// window is 10rem wide, and a page may not scroll sideways, so a label's word wider than the column
// still breaks there rather than overflow the page.)
for (const percent of [100]) {
  test(`the consent preferences in the page keep their heading's and buttons' words whole at 320px with the text at ${String(percent)}%, in every design and UX mode`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 320, height: 640 });
    await openConsent(page, { query: "?granted" });
    await setBrowserTextSize(page, percent);
    const broken: string[] = [];
    for (const design of DESIGNS) {
      for (const ux of UX_MODES) {
        await applyAxes(page, { design, ux });
        for (const word of await brokenWords(page, "prefs"))
          broken.push(`${design}/${ux}: ${word}`);
      }
    }
    expect(broken).toEqual([]);
  });
}

// With the text at 200% a 320px window is 10rem, and the panel in the page cannot scroll sideways,
// so a word of a label or the heading wider than the column must break: there, and only under a
// 14rem window, it breaks at a syllable with a hyphen, in the page's language, not at any letter.
test("the consent preferences in the page hyphenate their heading and labels only where the window is under 14rem", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openConsent(page, { query: "?granted" });
  const hyphenation = () =>
    page.evaluate(() => {
      const root = document.getElementById("prefs")?.shadowRoot;
      if (!root) throw new Error("the preferences panel is not drawn");
      const texts = [
        root.querySelector(".heading"),
        ...[...root.querySelectorAll("idg-button")].map((button) =>
          button.shadowRoot?.querySelector(".label"),
        ),
      ];
      return [
        ...new Set(
          texts.map((text) =>
            text
              ? `${getComputedStyle(text).hyphens} ${text.closest("[lang]")?.getAttribute("lang") ?? document.documentElement.lang}`
              : "missing",
          ),
        ),
      ];
    });
  await setBrowserTextSize(page, 100);
  expect(await hyphenation()).toEqual(["manual en"]);
  await setBrowserTextSize(page, 200);
  expect(await hyphenation()).toEqual(["auto en"]);
});
