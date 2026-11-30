import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { ENGINES, settled } from "./misfits";
import { COMPONENT_ROUTES, LAYOUTS, TABLE_PAGES, hydrated } from "./pages";
import { TABLE_ENGINES, TABLE_HALVES, tablesTag } from "./parts";

// A table is fully visible in its box, or drawn as cards: it scrolls only as a last resort, for a
// word that cannot be broken, and no word of a cell is broken. Every page that has a table is taken
// through every UX mode, in the site's own look and in the one with the widest type (the terminal
// theme's monospace face and the pixel design's), from the narrowest window to the widest, in the
// engines that differ in how a table may switch. A page of the guides and the index of the
// components meet every layout with every UX mode and look; each of the component pages, whose
// tables are of one make, meets one layout with each, a different one for each page and pair, so
// that across the pages every layout meets every pair.

const WIDTHS = [320, 390, 820, 1152, 1440, 1920] as const;
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);
const LOOKS = [
  { name: "own", attributes: undefined },
  { name: "terminal/pixel", attributes: { theme: "terminal", design: "pixel" } },
] as const;

const SWEPT = [
  ...TABLE_PAGES.map(({ path }) => ({ path, every: true })),
  ...COMPONENT_ROUTES.map((route) => ({ path: route.path, every: false })),
];

// The pages with a table are read from the build, by the class of the box a table is drawn in, so
// a rename of that class would leave the sweep with nothing to sweep and every test of it green.
test("the sweep has the pages of the site that are known to have a table", () => {
  const paths = TABLE_PAGES.map(({ path }) => path);
  expect(paths.length).toBeGreaterThan(0);
  expect(paths).toEqual(
    expect.arrayContaining([
      "/identity/",
      "/tracking/",
      "/docs/getting-started/",
      "/docs/theming/",
    ]),
  );
});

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
  for (const [pageIndex, { path, every }] of SWEPT.entries()) {
    const half = TABLE_HALVES[pageIndex % TABLE_HALVES.length] ?? "a";
    test(
      `${path}${engine.name} draws every table whole or as cards, and breaks no word in one, in every UX mode and look${every ? ", every layout" : ""} and width`,
      { tag: tablesTag(engineKey, half) },
      async ({ page }) => {
        test.setTimeout(240_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(path);
        await hydrated(page, "site-content-page");
        if (engine.strip) {
          expect(await engine.strip(page), `${engine.name} taken out`).toBeGreaterThan(0);
        }
        const own = await page.evaluate(() => ({
          theme: document.documentElement.getAttribute("data-theme"),
          design: document.documentElement.getAttribute("data-design"),
        }));
        const problems = new Set<string>();
        for (const [uxIndex, ux] of UX_MODES.entries()) {
          for (const [lookIndex, look] of LOOKS.entries()) {
            const layouts = every
              ? LAYOUTS
              : [LAYOUTS[(pageIndex + uxIndex + lookIndex) % LAYOUTS.length] ?? "top-bar"];
            for (const layout of layouts) {
              await page.evaluate(
                (attributes: Record<string, string | null>) => {
                  for (const [name, value] of Object.entries(attributes)) {
                    if (value === null) document.documentElement.removeAttribute(`data-${name}`);
                    else document.documentElement.setAttribute(`data-${name}`, value);
                  }
                },
                { ...own, ...look.attributes, layout, ux },
              );
              for (const width of WIDTHS) {
                await page.setViewportSize({ width, height: 900 });
                await settled(page);
                const found = await inspectTables(page);
                const where = `${look.name} ${layout}/${ux} at ${String(width)}px`;
                for (const what of found.broken) problems.add(`${where}: ${what} broken`);
                for (const what of found.scrolling) problems.add(`${where}: ${what} scrolls`);
              }
            }
          }
        }
        expect([...problems].slice(0, 40)).toEqual([]);
      },
    );
  }
}
