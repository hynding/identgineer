import type { Page } from "@playwright/test";
import { LAYOUTS } from "./axes";
import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";
import { inspectBar, setLinkCount } from "./top-bar-navigation";
import { withoutCalcSize } from "./without-calc-size";

// A top bar that wraps is taller than the bar of one row, and what the page keeps clear for it, when
// it scrolls a focused element or the target of a link into view, is as tall as the bar is: never the
// height of one row. Tab and Shift+Tab through the content do not leave what has focus under the bar.

const LOOKS = [
  { ux: "focus", width: 1280 },
  { ux: "comfortable", width: 1152 },
] as const;
const PROBES = 24;
const ENGINES = [
  { name: "chromium", strip: undefined },
  { name: "without calc-size()", strip: withoutCalcSize },
] as const;
// Enough links that the bar wraps whichever font draws it.
const LINKS = 20;

/** Puts links and the headings they point at in the content, far enough apart that the page scrolls. */
async function fillContent(page: Page): Promise<void> {
  await page.evaluate((count) => {
    const host = document.getElementById("shell");
    if (!host) throw new Error("missing");
    for (let index = 0; index < count; index += 1) {
      const block = document.createElement("div");
      block.style.blockSize = "260px";
      const heading = document.createElement("h2");
      heading.id = `target-${String(index)}`;
      heading.textContent = `Target ${String(index)}`;
      const link = document.createElement("a");
      link.className = "probe";
      link.href = `#target-${String((index + 7) % count)}`;
      link.textContent = `Probe ${String(index)}`;
      block.append(heading, link);
      host.append(block);
    }
  }, PROBES);
  await frames(page, 2);
}

interface Placement {
  readonly bar: { top: number; bottom: number };
  readonly padding: number;
}

function placement(page: Page): Promise<Placement> {
  return page.locator("#shell").evaluate((host) => {
    const header = host.shadowRoot?.querySelector('[part="header"]')?.getBoundingClientRect();
    if (!header) throw new Error("no bar");
    return {
      bar: { top: header.top, bottom: header.bottom },
      padding: Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
    };
  });
}

/** Whether the focused element's box is under the bar, and where. */
function hiddenFocus(page: Page): Promise<string | undefined> {
  return page.locator("#shell").evaluate((host) => {
    const header = host.shadowRoot?.querySelector('[part="header"]')?.getBoundingClientRect();
    const focused = document.activeElement;
    if (!header || !focused?.classList.contains("probe")) return "focus is not on a probe";
    const box = focused.getBoundingClientRect();
    return box.bottom > header.top && box.top < header.bottom
      ? `${focused.textContent} spans ${String(Math.round(box.top))} to ${String(Math.round(box.bottom))}, under the bar (${String(Math.round(header.bottom))})`
      : undefined;
  });
}

for (const engine of ENGINES)
  for (const look of LOOKS) {
    test.describe(`a wrapped top bar, ${look.ux} at ${String(look.width)}px, ${engine.name}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await openShell(page, { width: look.width, height: 700, layout: "top-bar", ux: look.ux });
        if (engine.strip) await engine.strip(page);
        await setLinkCount(page, LINKS);
        await fillContent(page);
      });

      test("the page keeps clear of the bar as tall as the bar is", async ({ page }) => {
        const bar = await inspectBar(page);
        expect(bar.height, "the bar wraps").toBeGreaterThan(bar.barSize + 20);
        const found = await placement(page);
        expect(found.padding).toBeCloseTo(found.bar.bottom, 0);
        // It is a rule of a stylesheet the page adopts, not an attribute the markup would carry.
        const attributes = await page.evaluate(() => [
          document.documentElement.style.getPropertyValue("--idg-layout-pinned-inset"),
          document
            .getElementById("shell")
            ?.shadowRoot?.querySelector("header")
            ?.getAttribute("style"),
        ]);
        expect(attributes).toEqual(["", null]);
      });

      test("Tab and Shift+Tab through the content never leave focus under the bar", async ({
        page,
      }) => {
        await page.evaluate(() => {
          window.scrollTo(0, 600);
          document.querySelector<HTMLElement>(".probe")?.focus({ preventScroll: true });
        });
        const hidden: string[] = [];
        for (const key of ["Tab", "Shift+Tab"]) {
          for (let step = 0; step < PROBES - 2; step += 1) {
            await page.keyboard.press(key);
            await frames(page, 1);
            const problem = await hiddenFocus(page);
            if (problem) hidden.push(`${key} ${String(step)}: ${problem}`);
          }
        }
        expect(hidden).toEqual([]);
      });

      test("the target of a link in the page lands below the bar", async ({ page }) => {
        const hidden: string[] = [];
        for (const index of [3, 11, 19, 5]) {
          await page.evaluate((target) => {
            window.location.hash = `#target-${String(target)}`;
          }, index);
          await frames(page, 3);
          const found = await placement(page);
          const top = await page.evaluate(
            (target) =>
              document.getElementById(`target-${String(target)}`)?.getBoundingClientRect().top,
            index,
          );
          if (top === undefined || top < found.bar.bottom - 1) {
            hidden.push(
              `target ${String(index)} at ${String(top)}, the bar ends at ${String(found.bar.bottom)}`,
            );
          }
        }
        expect(hidden).toEqual([]);
      });

      test("the page keeps clear of one row again when the navigation fits one", async ({
        page,
      }) => {
        await setLinkCount(page, 3);
        await page.setViewportSize({ width: 1920, height: 700 });
        await frames(page, 3);
        const bar = await inspectBar(page);
        expect(bar.height, "the bar is one row").toBeLessThan(bar.barSize + 8);
        const found = await placement(page);
        expect(found.padding).toBeCloseTo(found.bar.bottom, 0);
      });
    });
  }

// Every layout clears what it pins and nothing else: the bar of the top bar, the strip of actions of
// the dashboard, and in the layouts that pin no bar, nothing.
for (const layout of LAYOUTS) {
  test(`${layout}: the page keeps clear of the bar this layout pins, as it is drawn`, async ({
    page,
  }) => {
    await openShell(page, { width: 1280, height: 700, layout });
    const { padding, pinned } = await page.locator("#shell").evaluate((host) => {
      const pinnedHeights = ["header", "actions"].flatMap((name) => {
        const element = host.shadowRoot?.querySelector<HTMLElement>(`[part="${name}"]`);
        if (!element) return [];
        const { position, display } = getComputedStyle(element);
        return position === "sticky" && display !== "contents"
          ? [element.getBoundingClientRect().height]
          : [];
      });
      return {
        padding: Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
        pinned: Math.max(0, ...pinnedHeights),
      };
    });
    if (layout === "top-bar" || layout === "dashboard") {
      expect(pinned, "the layout pins a bar").toBeGreaterThan(0);
    }
    expect(padding).toBeCloseTo(pinned, 0);
  });
}
