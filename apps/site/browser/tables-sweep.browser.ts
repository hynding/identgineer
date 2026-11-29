import { expect, test } from "./fixtures";
import { ENGINES, settled } from "./misfits";
import { COMPONENT_ROUTES, LAYOUTS, hydrated } from "./pages";
import { TABLE_ENGINES, TABLE_HALVES, tablesTag } from "./parts";

// A table of the reference is fully visible in its box, or drawn as cards: it scrolls only as a
// last resort, for a word that cannot be broken, and no word of a cell is broken. Every table of
// every component page is taken through every layout and the four sizes of type that matter,
// from the narrowest window to the widest, in the engines that differ in how a table may switch.

const WIDTHS = [320, 390, 820, 1152, 1440, 1920] as const;
const UX_MODES = ["comfortable", "compact", "spacious", "focus"] as const;

interface Found {
  readonly broken: string[];
  readonly scrolling: string[];
}

function inspectTables(page: import("@playwright/test").Page): Promise<Found> {
  return page.evaluate(() => {
    const broken: string[] = [];
    const scrolling: string[] = [];
    for (const box of document.querySelectorAll<HTMLElement>(".table-scroll")) {
      const table = box.querySelector("table");
      if (!table) continue;
      const cards = getComputedStyle(table).display === "block";
      const over = box.scrollWidth - box.clientWidth;
      const name = document.getElementById(box.getAttribute("aria-labelledby") ?? "")?.textContent;
      if (over > 1) {
        scrolling.push(
          `"${String(name)}" ${cards ? "as cards" : "as a table"} by ${String(over)}px`,
        );
      }
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.parentElement?.checkVisibility()) continue;
        for (const word of (node.textContent ?? "").matchAll(/\S+/g)) {
          const lineOf = (from: number, to: number) => {
            const range = document.createRange();
            range.setStart(node, from);
            range.setEnd(node, to);
            return new Set(
              [...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)),
            );
          };
          const start = word.index;
          if (lineOf(start, start + word[0].length).size < 2) continue;
          // A break after a hyphen, a slash or any mark is a place to break; a break between two
          // letters or digits is inside a word.
          for (let at = 0; at < word[0].length - 1; at += 1) {
            const pair = word[0].slice(at, at + 2);
            if (!/^[\p{L}\p{N}]{2}$/u.test(pair)) continue;
            if (lineOf(start + at, start + at + 2).size > 1) {
              broken.push(`"${word[0]}" in "${String(name)}"`);
              break;
            }
          }
        }
      }
    }
    return { broken, scrolling };
  });
}

for (const engineKey of TABLE_ENGINES) {
  const engine = ENGINES.find((each) => each.key === engineKey);
  if (!engine) throw new Error(engineKey);
  for (const [index, route] of COMPONENT_ROUTES.entries()) {
    const half = TABLE_HALVES[index % TABLE_HALVES.length] ?? "a";
    test(
      `${route.path}${engine.name} draws every table whole or as cards, and breaks no word in one, in every layout, UX mode and width`,
      { tag: tablesTag(engineKey, half) },
      async ({ page }) => {
        test.setTimeout(240_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(route.path);
        await hydrated(page, "site-content-page");
        if (engine.strip) {
          expect(await engine.strip(page), `${engine.name} taken out`).toBeGreaterThan(0);
        }
        const problems = new Set<string>();
        for (const layout of LAYOUTS) {
          for (const ux of UX_MODES) {
            await page.evaluate(
              (look) => {
                for (const [name, value] of Object.entries(look)) {
                  document.documentElement.setAttribute(`data-${name}`, value);
                }
              },
              { layout, ux },
            );
            for (const width of WIDTHS) {
              await page.setViewportSize({ width, height: 900 });
              await settled(page);
              const found = await inspectTables(page);
              const where = `${layout}/${ux} at ${String(width)}px`;
              for (const what of found.broken) problems.add(`${where}: ${what} broken`);
              for (const what of found.scrolling) problems.add(`${where}: ${what} scrolls`);
            }
          }
        }
        expect([...problems].slice(0, 40)).toEqual([]);
      },
    );
  }
}
