import { expect, test } from "./fixtures";
import { hydrated } from "./pages";

// The tables of the reference: each is fully visible in its box or drawn as cards, never cut at
// an edge, and its caption reads whole beside it, wherever the page is read.

const PAGES = ["/components/", "/components/idg-input/", "/components/idg-toast/"] as const;

test.describe("a table drawn as cards", () => {
  test("is marked in its markup as a table with a header and row groups, and each cell is named by its own text", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/components/idg-input/");
    await hydrated(page, "site-content-page");
    const markup = await page.locator("table[class^='table-cols']").evaluateAll((tables) =>
      tables.map((table) => ({
        headers: [...table.querySelectorAll("th")].map((th) => th.getAttribute("role")),
        groups: [...table.querySelectorAll("thead, tbody")].map((group) =>
          group.getAttribute("role"),
        ),
      })),
    );
    expect(markup.length).toBeGreaterThan(0);
    for (const { headers, groups } of markup) {
      expect(new Set(headers)).toEqual(new Set(["columnheader"]));
      expect(new Set(groups)).toEqual(new Set(["rowgroup"]));
    }
    // The column's name is drawn before each cell for the eye; the cell's name is its own text.
    const cells = page.locator("table[class^='table-cols'] tbody tr:first-child td");
    for (const index of [0, 1, 2]) {
      const cell = cells.nth(index);
      const label = await cell.getAttribute("data-label");
      const text = (await cell.textContent()) ?? "";
      const named = await cell.ariaSnapshot();
      expect(label).not.toBeNull();
      if (!text.includes(label ?? "")) expect(named, `cell ${String(index)}`).not.toContain(label);
    }
  });
});

test.describe("a table's caption", () => {
  for (const width of [320, 390]) {
    test(`wraps inside the box the table is read in, at ${String(width)}px with the largest type`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const path of PAGES) {
        await page.goto(`${path}?idg-theme=terminal&idg-scheme=dark&idg-ux=spacious`);
        await hydrated(page, "site-content-page");
        const cut = await page.locator(".table-scroll").evaluateAll((boxes) =>
          boxes.flatMap((box) => {
            const caption = document.getElementById(box.getAttribute("aria-labelledby") ?? "");
            if (!caption) return ["a table without its caption"];
            const seen = caption.getBoundingClientRect();
            const room = box.getBoundingClientRect();
            const problems: string[] = [];
            if (seen.right > room.right + 1 || seen.left < room.left - 1) {
              problems.push(`"${caption.textContent}" reaches past the box`);
            }
            if (caption.scrollWidth > caption.clientWidth + 1) {
              problems.push(`"${caption.textContent}" is wider than itself`);
            }
            return problems;
          }),
        );
        expect(cut, path).toEqual([]);
      }
    });
  }
});

test.describe("a table with many columns", () => {
  for (const ux of ["comfortable", "spacious", "focus"]) {
    test(`is fully visible or drawn as cards from 820 to 1920px, in ${ux}`, async ({ page }) => {
      const cut: string[] = [];
      for (const width of [820, 1100, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        for (const path of PAGES) {
          await page.goto(`${path}?idg-ux=${ux}`);
          await hydrated(page, "site-content-page");
          const found = await page.locator(".table-scroll").evaluateAll((boxes) =>
            boxes
              .filter((box) => box.querySelector("table[class^='table-cols']"))
              .filter((box) => box.scrollWidth > box.clientWidth)
              .map(
                (box) =>
                  `${String(box.getAttribute("aria-labelledby"))} by ${String(box.scrollWidth - box.clientWidth)}px`,
              ),
          );
          for (const table of found) cut.push(`${path} at ${String(width)}px: ${table}`);
        }
      }
      expect(cut).toEqual([]);
    });
  }
});
