import type { Page } from "@playwright/test";
import { DESIGNS, LAYOUTS, UX_MODES, applyAxes } from "./axes";
import { buildBrandColumn, openBrandExport } from "./brand-page";
import { expect, test } from "./fixtures";
import { setBrowserTextSize } from "./text-size";

// The brand elements and the surfaces a brand preview puts them on, in a column of the narrowest
// phone less a page's gutters (no wider than any the documentation site gives them), with the
// browser's text at twice its size: in every design, UX mode and layout, each wraps its text between
// words and never inside one. At the browser's own size they are as they always were
// (ordinary-size-intrinsic.browser.ts).

/** The words, as letters and digits with any full stops and commas between them, that sit on more than one line. */
function brokenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const broken: string[] = [];
    const visit = (root: Node) => {
      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node instanceof Element) {
          if (node.shadowRoot) visit(node.shadowRoot);
          continue;
        }
        const element = node.parentElement;
        if (!element?.checkVisibility()) continue;
        const range = document.createRange();
        for (const word of (node.textContent ?? "").matchAll(
          /[\p{L}\p{N}][\p{L}\p{N},.]*[\p{L}\p{N}]/gu,
        )) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const tops = [...range.getClientRects()]
            .filter((line) => line.width > 0)
            .map((line) => line.top);
          if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 3) {
            let host: Node = element;
            while (host.getRootNode() instanceof ShadowRoot) {
              host = (host.getRootNode() as ShadowRoot).host;
            }
            const where = element.getAttribute("part") ?? element.localName;
            broken.push(`"${word[0]}" in ${(host as Element).localName} ${where}`);
          }
        }
      }
    };
    const column = document.getElementById("column");
    if (!column) throw new Error("the column is not built");
    visit(column);
    return [...new Set(broken)];
  });
}

for (const design of DESIGNS) {
  test(`the brand elements, a card and an alert keep their words whole in a column of a 320px window with the text at 200% in ${design}, in every UX mode and layout`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 320, height: 800 });
    await openBrandExport(page);
    await buildBrandColumn(page);
    await setBrowserTextSize(page, 200);
    const broken: string[] = [];
    for (const [uxIndex, ux] of UX_MODES.entries()) {
      for (const [layoutIndex, layout] of LAYOUTS.entries()) {
        // Every layout with every UX mode would be the same widths many times over: each UX mode
        // meets two layouts, and every layout is met.
        if ((uxIndex + layoutIndex) % 4 !== 0) continue;
        await applyAxes(page, { design, ux, layout });
        for (const word of await brokenWords(page)) broken.push(`${ux}/${layout}: ${word}`);
      }
    }
    expect(broken).toEqual([]);
  });
}
