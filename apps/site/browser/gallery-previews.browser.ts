import { REGISTRY, type VariationAxis } from "@identgineer/variations";
import type { Page } from "@playwright/test";
import { drawnScreenshot } from "@identgineer/components/browser/drawn-screenshot";
import { COMBINATIONS } from "../src/gallery/gallery-records";
import { countsLine } from "../src/gallery/gallery-counts";
import { expect, test } from "./fixtures";
import { LAYOUTS, hydrated } from "./pages";

const AXES: readonly VariationAxis[] = ["theme", "design", "layout", "ux"];

async function open(page: Page, query = "", width = 1440): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/variations/${query}`);
  await hydrated(page, "site-variations");
}

/** `#rrggbb` as the `rgb(r, g, b)` a browser reports a colour in. */
function rgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
}

test.describe("the gallery's previews", () => {
  // What a viewer sees of a tile in a still frame is what its elements compute to: colours, shapes,
  // sizes, places and the cues a mode sets. Two tiles of an axis must differ in several of them,
  // not in a pixel, so a tile that is scoped to the wrong value, or drawn the same as another,
  // fails here.
  test("make every tile of every axis differ from the others in several things a viewer sees in a still frame", async ({
    page,
  }) => {
    await open(page);
    for (const axis of AXES) {
      const previews = page.locator(`li[data-axis="${axis}"] .tile-preview`);
      expect(await previews.count()).toBe(REGISTRY[axis].variations.length);
      const seen = await previews.evaluateAll((all) =>
        all.map((preview) => {
          const origin = preview.getBoundingClientRect();
          const cues: string[] = [];
          const elements: Element[] = [];
          const collect = (element: Element) => {
            elements.push(element);
            for (const child of element.shadowRoot?.children ?? []) collect(child);
            for (const child of element.children) collect(child);
          };
          collect(preview);
          for (const element of elements) {
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            // A box with no size is not seen (a hidden label sits far from its tile and moves
            // with the page's scroll), so it is not a cue.
            if (box.width === 0 || box.height === 0) continue;
            cues.push(
              [
                style.backgroundColor,
                style.color,
                style.borderTopLeftRadius,
                style.borderTopWidth,
                style.borderTopStyle,
                style.borderTopColor,
                style.backdropFilter,
                style.backgroundImage,
                style.boxShadow,
                style.fontFamily,
                style.fontSize,
                style.fontWeight,
                style.textTransform,
                style.outlineWidth,
                style.opacity,
                style.transform,
                style.transitionTimingFunction,
                style.transitionDuration,
                style.animationTimingFunction,
                style.animationDuration,
                Math.round(box.left - origin.left),
                Math.round(box.top - origin.top),
                Math.round(box.width),
                Math.round(box.height),
              ].join("|"),
            );
          }
          return cues;
        }),
      );
      for (let first = 0; first < seen.length; first += 1) {
        for (let second = first + 1; second < seen.length; second += 1) {
          const one = seen[first] ?? [];
          const other = seen[second] ?? [];
          let differing = Math.abs(one.length - other.length);
          for (let at = 0; at < Math.min(one.length, other.length); at += 1) {
            if (one[at] !== other[at]) differing += 1;
          }
          expect(
            differing,
            `${axis} tiles ${String(REGISTRY[axis].variations[first]?.id ?? first)} and ${String(REGISTRY[axis].variations[second]?.id ?? second)}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  test("show each UX mode's feel in a still frame: how its easing curves, how long it takes, how far a hover lifts and a press squashes", async ({
    page,
  }) => {
    await open(page);
    const modes = await page.locator('li[data-axis="ux"] .tile-preview').evaluateAll((all) =>
      all.map((preview) => {
        const ghosts = [...preview.querySelectorAll(".ux-ghost")].map((ghost) =>
          Math.round(ghost.getBoundingClientRect().left),
        );
        const style = (selector: string) => {
          const element = preview.querySelector(selector);
          if (element === null) throw new Error(`no ${selector}`);
          return getComputedStyle(element);
        };
        return {
          ghosts: ghosts.join(),
          lift: style(".ux-lifted").translate,
          press: style(".ux-pressed").scale,
          gauge: Math.round(
            preview.querySelector(".ux-gauge-fill")?.getBoundingClientRect().width ?? -1,
          ),
        };
      }),
    );
    const mode = (id: string) => {
      const at = REGISTRY.ux.variations.findIndex((each) => each.id === id);
      const found = modes[at];
      if (found === undefined) throw new Error(`no ${id} tile`);
      return found;
    };
    for (const [first, second] of [
      ["comfortable", "playful"],
      ["comfortable", "calm"],
      ["playful", "calm"],
    ] as const) {
      const one = mode(first);
      const other = mode(second);
      expect(one.ghosts, `${first} and ${second} curve`).not.toBe(other.ghosts);
      expect(one.gauge, `${first} and ${second} duration`).not.toBe(other.gauge);
    }
    expect(mode("playful").lift).not.toBe(mode("comfortable").lift);
    expect(mode("playful").press).not.toBe(mode("comfortable").press);
    expect(mode("calm").lift).not.toBe(mode("comfortable").lift);
  });

  test("show a theme's heading in its display face, and its colours in both schemes", async ({
    page,
  }) => {
    await open(page);
    for (const theme of REGISTRY.theme.variations) {
      const tile = page.locator(`li[data-axis="theme"][data-value="${theme.id}"] .tile-preview`);
      for (const scheme of ["light", "dark"] as const) {
        const half = tile.locator(`[data-scheme="${scheme}"]`);
        const heading = half.locator(".sample-heading");
        await expect(heading).toBeVisible();
        const family = await heading.evaluate((element) => ({
          used: getComputedStyle(element).fontFamily,
          wanted: getComputedStyle(element).getPropertyValue("--idg-font-family-display").trim(),
        }));
        expect(family.used, `${theme.id} heading`).toBe(family.wanted);
        const { bg, surface, text, accent, accentSubtle } = theme.preview.swatches[scheme];
        const colours = await half
          .locator(".scheme-swatch")
          .evaluateAll((all) => all.map((swatch) => getComputedStyle(swatch).backgroundColor));
        expect(colours, `${theme.id} ${scheme}`).toEqual(
          [bg, surface, text, accent, accentSubtle].map(rgb),
        );
      }
    }
  });

  test("show what a UX mode sets, as sizes and cues a still frame can tell apart", async ({
    page,
  }) => {
    await open(page);
    const modes = await page.locator('li[data-axis="ux"] .tile-preview').evaluateAll((all) =>
      all.map((preview) => {
        const box = (selector: string) => preview.querySelector(selector)?.getBoundingClientRect();
        const style = (selector: string) => {
          const element = preview.querySelector(selector);
          return element === null ? undefined : getComputedStyle(element);
        };
        return {
          control: Math.round(box(".ux-control")?.height ?? 0),
          measure: Math.round(box(".ux-measure")?.width ?? 0),
          text: Number.parseFloat(style(".ux-type")?.fontSize ?? "0"),
          ring: Number.parseFloat(style(".ux-focused")?.outlineWidth ?? "0"),
          hint: Number(style(".ux-hint")?.opacity ?? "0"),
          shortcut: Number(style(".ux-kbd")?.opacity ?? "0"),
          gap: Math.round(Number.parseFloat(style(".ux-controls")?.columnGap ?? "0")),
        };
      }),
    );
    const distinct = (pick: (mode: (typeof modes)[number]) => number) =>
      new Set(modes.map(pick)).size;
    expect(distinct((mode) => mode.control)).toBeGreaterThanOrEqual(5);
    expect(distinct((mode) => mode.measure)).toBeGreaterThanOrEqual(5);
    expect(distinct((mode) => mode.text)).toBeGreaterThanOrEqual(5);
    expect(distinct((mode) => mode.gap)).toBeGreaterThanOrEqual(4);
    expect(distinct((mode) => mode.ring)).toBeGreaterThanOrEqual(3);
    expect(modes.filter((mode) => mode.hint > 0)).toHaveLength(1);
    expect(modes.filter((mode) => mode.shortcut > 0)).toHaveLength(1);
  });

  test("fill the tile of a UX mode, whatever its width, with no more than a fifth of it empty", async ({
    page,
  }) => {
    for (const width of [820, 1440, 1920]) {
      await open(page, "", width);
      const empty = await page.locator('li[data-axis="ux"] .tile-preview').evaluateAll((all) =>
        all.map((preview) => {
          const frame = preview.getBoundingClientRect();
          const room = frame.height - Number.parseFloat(getComputedStyle(preview).paddingBlock);
          const sample = preview.querySelector(".ux-sample")?.getBoundingClientRect();
          if (!sample) throw new Error("no sample");
          return {
            mode: preview.getAttribute("data-ux"),
            share: Math.round(((frame.bottom - sample.bottom) / room) * 100) / 100,
          };
        }),
      );
      for (const { mode, share } of empty) {
        expect(share, `${String(mode)} at ${String(width)}px`).toBeLessThanOrEqual(0.2);
      }
    }
  });

  test("name what each UX mode is by a word on its tile, a different one for each of the eight", async ({
    page,
  }) => {
    await open(page);
    const traits = await page
      .locator('li[data-axis="ux"] .tile-preview .ux-trait')
      .evaluateAll((all) => all.map((element) => element.textContent.trim()));
    expect(traits).toHaveLength(REGISTRY.ux.variations.length);
    expect(new Set(traits).size).toBe(traits.length);
    for (const trait of traits) expect(trait.length).toBeGreaterThan(0);
  });

  test("move a UX mode's motion sample when its tile is hovered, and keep it still for a visitor who asks for less motion", async ({
    page,
  }) => {
    const travelled = async (): Promise<number> => {
      const dot = page.locator('li[data-value="playful"] .ux-dot');
      const before = (await dot.boundingBox())?.x ?? 0;
      await page.locator('li[data-value="playful"]').hover();
      await page.waitForTimeout(900);
      return ((await dot.boundingBox())?.x ?? 0) - before;
    };
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page);
    expect(await travelled()).toBeGreaterThan(20);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page);
    expect(await travelled()).toBeLessThanOrEqual(1);
  });

  test("draw each layout as a wireframe with its regions and its navigation", async ({ page }) => {
    await open(page);
    expect(LAYOUTS).toHaveLength(8);
    const wireframes = await page
      .locator('li[data-axis="layout"] .layout-thumb')
      .evaluateAll((all) =>
        all.map((thumb) => {
          const shown = (selector: string) =>
            [...thumb.querySelectorAll(selector)].filter(
              (part) => part.getBoundingClientRect().width > 0,
            ).length;
          return {
            regions: shown(".t-bar, .t-rail, .t-hero, .t-main, .t-aside, .t-foot, .t-tile"),
            links: shown(".t-link"),
            heading: shown(".t-title"),
          };
        }),
      );
    for (const wireframe of wireframes) {
      expect(wireframe.regions).toBeGreaterThanOrEqual(3);
      expect(wireframe.links).toBeGreaterThanOrEqual(3);
      expect(wireframe.heading).toBeGreaterThanOrEqual(1);
    }
  });

  test("draw each combination as a small page in its theme, its design and its layout", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await open(page);
    const previews = page.locator(".combo .combo-preview");
    await expect(previews).toHaveCount(COMBINATIONS.length);
    for (const [index, combination] of COMBINATIONS.entries()) {
      const preview = previews.nth(index);
      await expect(preview).toHaveAttribute("data-theme", combination.state.theme);
      await expect(preview).toHaveAttribute("data-design", combination.state.design);
      await expect(preview).toHaveAttribute("data-ux", combination.state.ux);
      await expect(preview.locator(".layout-thumb")).toHaveAttribute(
        "data-layout",
        combination.state.layout,
      );
      const theme = REGISTRY.theme.variations.find((value) => value.id === combination.state.theme);
      const background = await preview.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      expect(background).toBe(rgb(theme?.preview.swatches.light.bg ?? "#000000"));
    }
    const frames = new Set<string>();
    for (let index = 0; index < COMBINATIONS.length; index += 1) {
      frames.add((await drawnScreenshot(previews.nth(index))).toString("base64"));
    }
    expect(frames.size).toBe(COMBINATIONS.length);
  });

  test("count the values in its lede and in the page's title area from the registries", async ({
    page,
  }) => {
    await open(page);
    await expect(page.locator(".page-hero .lede")).toContainText(countsLine());
  });
});

/** The columns and rows of the tiles of a list, and the tiles in its last row. */
async function gridOf(page: Page, selector: string) {
  return page.locator(selector).evaluate((list) => {
    const boxes = [...list.children].map((child) => child.getBoundingClientRect());
    const lefts = new Set(boxes.map((box) => Math.round(box.left)));
    const tops = [...new Set(boxes.map((box) => Math.round(box.top)))].sort((a, b) => a - b);
    const last = boxes.filter((box) => Math.round(box.top) === tops.at(-1)).length;
    return {
      columns: lefts.size,
      rows: tops.length,
      last,
      height: list.getBoundingClientRect().height,
    };
  });
}

test.describe("the gallery's grid", () => {
  for (const [width, columns] of [
    [390, 1],
    [820, 2],
    [1440, 3],
    [1920, 3],
  ] as const) {
    test(`sets a list of tiles in at least ${String(columns)} columns at ${String(width)}px, with no row of one`, async ({
      page,
    }) => {
      await open(page, "", width);
      for (const axis of AXES) {
        const grid = await gridOf(page, `ul.gallery-tiles:has(li[data-axis="${axis}"])`);
        expect(grid.columns, `${axis} at ${String(width)}`).toBeGreaterThanOrEqual(columns);
        if (grid.columns > 1) expect(grid.last).not.toBe(1);
      }
    });
  }

  test("keeps the tiles from standing in one tall column in a narrow reading layout with large type", async ({
    page,
  }) => {
    await open(page, "?idg-layout=centered&idg-ux=focus", 1440);
    const grid = await gridOf(page, 'ul.gallery-tiles:has(li[data-axis="theme"])');
    expect(grid.columns).toBeGreaterThanOrEqual(2);
    const total = await page.evaluate(() => document.documentElement.scrollHeight);
    // Large type is a fifth taller again than the default look's 8,600px; one column was 18,000.
    expect(total).toBeLessThan(14000);
  });

  // The contents list stands above the sections, in a row, in every layout, so that the tiles have
  // the whole width of the page's content and no column beside them is left empty.
  for (const width of [820, 1440, 1920]) {
    test(`gives the tiles the page's whole content width in every layout at ${String(width)}px`, async ({
      page,
    }) => {
      for (const layout of LAYOUTS) {
        await open(page, `?idg-layout=${layout}`, width);
        const found = await page.evaluate(() => {
          const contents = document.querySelector("nav.contents")?.getBoundingClientRect();
          const section = document.querySelector("section.prose-section")?.getBoundingClientRect();
          const article = document.querySelector("article.gallery")?.getBoundingClientRect();
          const room = document.querySelector(".gallery-room")?.getBoundingClientRect();
          const lists = [...document.querySelectorAll<HTMLElement>("ul.gallery-tiles")].map(
            (list) => {
              const tops = [...list.children].map((tile) =>
                Math.round(tile.getBoundingClientRect().top),
              );
              const columns = tops.filter((top) => top === tops[0]).length;
              return { count: list.children.length, columns };
            },
          );
          return {
            asides: document.querySelectorAll('nav[slot="aside"]').length,
            above:
              contents !== undefined && section !== undefined && contents.bottom <= section.top,
            share: article && room ? room.width / article.width : 0,
            lists,
          };
        });
        expect(found.asides, `${layout}: no copy of the contents in an aside`).toBe(0);
        expect(found.above, `${layout}: contents above the sections`).toBe(true);
        expect(found.share, `${layout}: the tiles' room is the article's`).toBeGreaterThan(0.9);
        for (const { count, columns } of found.lists) {
          if (columns > 1) {
            expect(
              count % columns,
              `${layout} at ${String(width)}px: ${String(count)} in ${String(columns)}`,
            ).toBe(0);
          }
        }
        const eight = found.lists.find((list) => list.count === 8);
        if (width >= 1440 && !["centered", "split-hero", "side-rail"].includes(layout)) {
          expect(eight?.columns, `${layout} at ${String(width)}px: eight tiles`).toBe(4);
        }
      }
    });
  }

  test("lays out a ninth value in full rows or with no row of one, at every width", async ({
    page,
  }) => {
    for (const width of [390, 820, 1100, 1440, 1920]) {
      await open(page, "", width);
      await page.locator('ul.gallery-tiles:has(li[data-axis="theme"])').evaluate((list) => {
        const first = list.firstElementChild;
        if (first === null) throw new Error("no tile");
        list.append(first.cloneNode(true));
        list.setAttribute("data-count", String(list.children.length));
      });
      const grid = await gridOf(page, 'ul.gallery-tiles:has(li[data-axis="theme"])');
      // Nine tiles are one to a row on a phone and three to a row from 820px, in three full rows:
      // the rows are read from where the tiles stand, so a count without rules (one column) fails.
      const columns = width < 820 ? 1 : 3;
      expect(grid, `${String(width)}px`).toMatchObject({
        columns,
        rows: 9 / columns,
        last: columns,
      });
    }
  });
});
