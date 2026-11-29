import type { Page } from "@playwright/test";
import { UX_MODES, applyAxes } from "./axes";
import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";
import { withoutCalcSize } from "./without-calc-size";
import { withoutStyleQueries } from "./without-style-queries";

// Cards in a switcher's row on a phone: the row is as wide as the page gives it, and a card in it
// holds its words whole in every UX mode, or the switcher puts the cards in a column instead.

const ENGINES = [
  { name: "with every feature", strip: undefined },
  { name: "without calc-size()", strip: withoutCalcSize },
  {
    name: "without calc-size() or container style queries",
    strip: async (page: Page) =>
      Math.min(await withoutCalcSize(page), await withoutStyleQueries(page)),
  },
] as const;

for (const engine of ENGINES) {
  test(`keeps the words of three cards whole on a 390px window, in every UX mode, ${engine.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await page.evaluate(() => {
      const holder = document.createElement("div");
      holder.id = "phone-box";
      holder.style.inlineSize = "330px";
      // The wider face a CI runner falls back to.
      holder.style.setProperty("--idg-font-family-body", '"DejaVu Sans", sans-serif');
      const row = document.createElement("idg-switcher");
      row.setAttribute("threshold", "m");
      row.setAttribute("gap", "s");
      for (const word of ["One", "Two", "Three"]) {
        const card = document.createElement("idg-card");
        card.textContent = word;
        row.append(card);
      }
      holder.append(row);
      document.body.prepend(holder);
    });
    await hydrated(page);
    if (engine.strip) expect(await engine.strip(page), "taken out").toBeGreaterThan(0);
    const problems: string[] = [];
    for (const ux of UX_MODES) {
      await applyAxes(page, { design: "outline", ux, theme: "citrus", scheme: "light" });
      await settleFrames(page);
      const broken = await page.evaluate(() => {
        const found: string[] = [];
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
            if (!node.parentElement?.checkVisibility()) continue;
            for (const word of (node.textContent ?? "").matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, word.index);
              range.setEnd(node, word.index + word[0].length);
              const tops = new Set(
                [...range.getClientRects()]
                  .filter((r) => r.width > 0)
                  .map((r) => Math.round(r.top)),
              );
              if (tops.size > 1) found.push(word[0]);
            }
          }
        };
        const holder = document.getElementById("phone-box");
        if (holder) visit(holder);
        return found;
      });
      for (const word of broken) problems.push(`${ux}: "${word}" broken`);
    }
    expect(problems).toEqual([]);
  });
}
