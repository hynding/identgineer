import type { Page } from "@playwright/test";
import { DESIGNS, UX_MODES, applyAxes } from "./axes";
import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";
import { withoutCalcSize } from "./without-calc-size";

// A button in a box narrower than its label's longest word plus its padding, in a window with room,
// keeps the word whole at any font: the label wraps between words, and the button reaches past the
// box as a button's smallest size allows. An engine without `calc-size()` must do the same, so the
// box is far narrower than any font's "Surprise" with the padding, and the case is run both ways.

async function placeInNarrowBox(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.getElementById("narrow-box")?.remove();
    const box = document.createElement("div");
    box.id = "narrow-box";
    box.style.inlineSize = "100px";
    box.style.display = "grid";
    box.style.gridTemplateColumns = "minmax(0, 1fr)";
    const button = document.createElement("idg-button");
    button.textContent = "Surprise me";
    box.append(button);
    document.body.prepend(box);
  });
  await hydrated(page);
}

function brokenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // The label's text is the button's own child, projected into its shadow root.
    const text = document.querySelector("#narrow-box idg-button")?.firstChild;
    if (!text) throw new Error("no label");
    const broken: string[] = [];
    for (const word of (text.textContent ?? "").matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      const tops = new Set([...range.getClientRects()].map((line) => Math.round(line.top)));
      if (tops.size > 1) broken.push(word[0]);
    }
    return broken;
  });
}

for (const engine of ["with calc-size()", "without calc-size()"] as const) {
  test(`a button in a box narrower than its longest word keeps the word whole, in every design and UX mode, ${engine}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await placeInNarrowBox(page);
    if (engine === "without calc-size()") {
      expect(await withoutCalcSize(page), "calc-size() taken out").toBeGreaterThan(0);
    }
    const failures: string[] = [];
    for (const design of DESIGNS) {
      for (const ux of UX_MODES) {
        await applyAxes(page, { design, ux });
        await settleFrames(page);
        const broken = await brokenWords(page);
        if (broken.length > 0) failures.push(`${design}/${ux}: ${broken.join(", ")}`);
      }
    }
    expect(failures).toEqual([]);
  });
}
