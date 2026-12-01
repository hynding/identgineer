import type { Page } from "@playwright/test";
import { UX_MODES } from "./axes";
import { expect, test } from "./fixtures";
import { frames, openShell, partTop, regions } from "./layout-shell-page";
import { gapsOf, inspectBar, marginsOf, rowsOf, setLinkCount } from "./top-bar-navigation";
import { withoutCalcSize } from "./without-calc-size";
import { withoutStyleQueries } from "./without-style-queries";

// From 72rem the top bar's navigation never scrolls and never hides a link. It takes the room beside
// it first, and where its links still do not fit one row they wrap onto more rows, balanced and
// centred, and the bar grows with them and stays pinned. Whatever the length of the navigation, the
// brand and the actions keep their room: nothing is drawn over them, and no link is under anything.

const WIDTHS = [1152, 1280, 1440, 1920] as const;
// The browser balances lines of text up to six rows, so the links are short, as the labels of a
// navigation are: twenty of them wrap onto a few rows, none of them alone.
const LINK_COUNTS = [3, 7, 20] as const;
const ENGINES = [
  { name: "chromium", strip: undefined, queries: true },
  { name: "without calc-size()", strip: withoutCalcSize, queries: true },
  { name: "without container style queries", strip: withoutStyleQueries, queries: false },
] as const;

/** Opens the menu where the layout keeps the navigation behind one. */
async function opened(page: Page): Promise<void> {
  const toggle = page.locator("#shell").locator('[part="toggle"]');
  if (await toggle.isVisible()) {
    await toggle.click();
    await frames(page, 6);
  }
}

for (const engine of ENGINES) {
  for (const direction of ["ltr", "rtl"] as const) {
    for (const ux of UX_MODES) {
      test(`top-bar in ${ux}, ${engine.name}, reading ${direction}: no link is cut or crowded, whatever the length of the navigation`, async ({
        page,
      }) => {
        test.setTimeout(90_000);
        await page.emulateMedia({ reducedMotion: "reduce" });
        const problems: string[] = [];
        for (const width of WIDTHS) {
          await openShell(page, { width, height: 700, layout: "top-bar", ux, direction });
          if (engine.strip) await engine.strip(page);
          for (const count of LINK_COUNTS) {
            await setLinkCount(page, count);
            // An engine without style queries keeps the navigation behind the menu button.
            if (!engine.queries) await opened(page);
            const where = `${String(count)} links at ${String(width)}px`;
            const bar = await inspectBar(page);
            for (const cut of bar.cut) problems.push(`${where}: ${cut}`);
            for (const clip of bar.clips) problems.push(`${where}: ${clip}`);
            if (engine.queries) {
              // The bar grows with its rows: every link, with its ring, is inside the bar's box, and the
              // page starts below it, not under the rows the bar did not make room for.
              for (const link of bar.links) {
                const top = link.top - bar.ring;
                const bottom = link.bottom + bar.ring;
                if (top < bar.header.top - 0.5 || bottom > bar.header.bottom + 0.5) {
                  problems.push(
                    `${where}: a link and its ring (${String(Math.round(top))} to ${String(Math.round(bottom))}) are not inside the bar (${String(Math.round(bar.header.top))} to ${String(Math.round(bar.header.bottom))})`,
                  );
                }
              }
              if (bar.pageTop < bar.header.bottom - 0.5) {
                problems.push(`${where}: the page starts under the bar`);
              }
              if (bar.scrollsAcross > 1 || bar.scrollsAlong > 1) {
                problems.push(`${where}: the navigation scrolls`);
              }
              const gaps = gapsOf(bar);
              for (const [side, gap] of Object.entries(gaps)) {
                if (gap < bar.least - 1) {
                  problems.push(
                    `${where}: ${String(Math.round(gap))}px on the ${side} of the links, the least being ${String(Math.round(bar.least))}px`,
                  );
                }
              }
              const rows = rowsOf(bar);
              for (const row of rows) {
                const { left, right } = marginsOf(bar, row);
                if (Math.abs(left - right) > 2) {
                  problems.push(
                    `${where}: a row of ${String(row.length)} is not centred (${String(Math.round(left))}px and ${String(Math.round(right))}px)`,
                  );
                }
              }
              // A navigation of one row leaves the bar the height the layout gives it (and its border).
              if (rows.length === 1 && bar.height > bar.barSize + 3) {
                problems.push(
                  `${where}: a bar of one row is ${String(Math.round(bar.height))}px tall, not ${String(Math.round(bar.barSize))}px`,
                );
              }
              if (rows.length > 1 && rows.some((row) => row.length === 1)) {
                problems.push(
                  `${where}: a link alone on a row (${rows.map((row) => String(row.length)).join("+")})`,
                );
              }
            }
            const brandOverActions =
              bar.brand.right > bar.actions.left &&
              bar.brand.left < bar.actions.right &&
              bar.brand.bottom > bar.actions.top &&
              bar.brand.top < bar.actions.bottom;
            if (brandOverActions) {
              problems.push(`${where}: the brand and the actions overlap`);
            }
            for (const link of bar.links) {
              for (const [name, other] of [
                ["brand", bar.brand],
                ["actions", bar.actions],
              ] as const) {
                const across = link.right > other.left && link.left < other.right;
                const down = link.bottom > other.top && link.top < other.bottom;
                if (across && down) problems.push(`${where}: a link is under the ${name}`);
              }
            }
          }
          if (engine.queries) {
            await setLinkCount(page, 20);
            // The fixture's content is shorter than the window plus the scroll below.
            await page.evaluate(() => {
              const spacer = document.createElement("div");
              spacer.style.blockSize = "3000px";
              document.getElementById("shell")?.append(spacer);
            });
            await frames(page, 2);
            const found = await regions(page);
            const beside =
              direction === "ltr"
                ? found.aside.x >= found.main.right - 1
                : found.aside.right <= found.main.x + 1;
            if (!beside) {
              problems.push(`${String(width)}px: the aside is not beside the content`);
            }
            await page.evaluate(() => {
              window.scrollTo(0, 400);
            });
            await frames(page, 3);
            if (Math.abs(await partTop(page, "header")) > 1) {
              problems.push(`${String(width)}px: the header does not stay at the top`);
            }
          }
        }
        expect(problems).toEqual([]);
      });
    }
  }
}

// A navigation of any length wraps into rows, balanced as far as the browser balances text: it does so
// for six lines at most (`text-wrap: balance` gives up beyond that), so up to six rows no row holds a
// single link while there are two or more. Beyond six rows the rows are still centred and nothing is cut
// or hidden, but the last may be short.
const MAX_BALANCED_ROWS = 6;

for (const ux of UX_MODES) {
  test(`top-bar in ${ux}: up to ${String(MAX_BALANCED_ROWS)} rows none is a link alone, and more rows are centred and whole, whatever the number of links and the width`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const problems: string[] = [];
    for (const width of WIDTHS) {
      await openShell(page, { width, height: 700, layout: "top-bar", ux });
      for (let count = 8; count <= 24; count += 1) {
        await setLinkCount(page, count);
        const bar = await inspectBar(page);
        const rows = rowsOf(bar);
        const where = `${String(count)} links at ${String(width)}px`;
        const shape = rows.map((row) => String(row.length)).join("+");
        if (
          rows.length <= MAX_BALANCED_ROWS &&
          rows.length > 1 &&
          rows.some((row) => row.length === 1)
        ) {
          problems.push(`${where}: ${shape}`);
        }
        for (const cut of bar.cut) problems.push(`${where}: ${cut}`);
        for (const row of rows) {
          const { left, right } = marginsOf(bar, row);
          if (Math.abs(left - right) > 2)
            problems.push(`${where}: a row is not centred (${shape})`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
}

// A label of one unbroken word, longer than the bar is wide, breaks inside itself: the link stays in
// the navigation's box and nothing is drawn over the actions or the brand.
for (const ux of UX_MODES) {
  test(`top-bar in ${ux}: a link of one unbroken word wider than the bar stays in the navigation`, async ({
    page,
  }) => {
    const problems: string[] = [];
    for (const width of WIDTHS) {
      await openShell(page, { width, height: 700, layout: "top-bar", ux });
      await page.evaluate(() => {
        const links = document.querySelectorAll('#shell > [slot="navigation"]');
        const last = links[links.length - 1];
        if (last) last.textContent = "W".repeat(120);
      });
      await frames(page, 3);
      const bar = await inspectBar(page);
      // Where the text is drawn, which a box that holds it does not say when the word overflows it.
      const text = await page.evaluate(() => {
        const last = [...document.querySelectorAll('#shell > [slot="navigation"]')].pop();
        const range = document.createRange();
        if (last) range.selectNodeContents(last);
        const boxes = [...range.getClientRects()];
        return {
          left: Math.min(...boxes.map((box) => box.left)),
          right: Math.max(...boxes.map((box) => box.right)),
        };
      });
      if (text.left < bar.navigation.left - 1 || text.right > bar.navigation.right + 1) {
        problems.push(`${String(width)}px: the text of a link is drawn past the navigation`);
      }
      for (const link of bar.links) {
        if (link.left < bar.navigation.left - 1 || link.right > bar.navigation.right + 1) {
          problems.push(
            `${String(width)}px: a link reaches ${String(Math.round(link.right - bar.navigation.right))}px past the navigation`,
          );
        }
        if (link.right > bar.actions.left && link.left < bar.actions.right) {
          problems.push(`${String(width)}px: a link is over the actions`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
}
