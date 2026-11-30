import type { Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { ENGINES, settled } from "./misfits";
import { LAYOUTS, hydrated } from "./pages";

// Every link of the site's navigation can be reached, and is in view when it is: in the bar, the
// rail or the panel the layout draws it in, at every width from a phone to a very large window,
// in every UX mode. A bar of links that scrolls with some of them out of sight and no sign of
// it is not reaching them; the layout either has room for all of them, or gives them a menu, or
// the bar scrolls and shades the edge it has more beyond, and the link is wholly in the bar once
// scrolled to.

const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);
const WIDTHS = [
  320, 390, 600, 820, 1024, 1100, 1152, 1200, 1280, 1366, 1440, 1600, 1800, 1920, 2200, 2560,
] as const;

/** The links that are not wholly inside every box that clips or scrolls them, once the menu is open. */
async function hiddenLinks(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const layout = document.querySelector("idg-layout");
    const toggle = layout?.shadowRoot?.querySelector<HTMLElement>('[part="toggle"]');
    const frames = async (slide: boolean) => {
      for (let frame = 0; frame < 3; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      if (!slide) return;
      // A panel slides in: the links are in view once they have stopped moving.
      const first = document.querySelector('a[slot="navigation"]');
      let before: number | undefined;
      let still = 0;
      for (let tries = 0; tries < 90 && still < 3; tries += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const box = first?.getBoundingClientRect();
        const now = box && box.width > 0 ? box.left : undefined;
        still = now !== undefined && now === before ? still + 1 : 0;
        before = now;
      }
    };
    const menu = toggle?.checkVisibility() === true ? toggle : undefined;
    if (menu) {
      menu.click();
      await frames(true);
    }
    const parentOf = (node: Element): Element | null => {
      if (node.assignedSlot) return node.assignedSlot;
      const parent = node.parentNode;
      return parent instanceof ShadowRoot ? parent.host : (parent as Element | null);
    };
    // The navigation of a bar scrolls along itself and shades each edge it has more beyond: a link it
    // has scrolled out of sight is reached by scrolling to it, which a focus does by itself, and the
    // shade says there is more. A box that only clips is not scrolled by a visitor, though a focus
    // scrolls it too, so it has to be one a visitor can scroll. The scroll is put back.
    const reachedByScrolling = (link: HTMLElement, box: Element, style: CSSStyleDeclaration) => {
      if (box.getAttribute("part") !== "navigation") return false;
      if (style.overflowX !== "auto" && style.overflowX !== "scroll") return false;
      const strips = [...box.querySelectorAll(".shade")];
      const shaded =
        strips.length === 2 &&
        strips.every((strip) => {
          const stripStyle = getComputedStyle(strip);
          return (
            stripStyle.position === "sticky" && stripStyle.backgroundImage.includes("gradient")
          );
        });
      if (!shaded) return false;
      const before = box.scrollLeft;
      link.focus();
      const edge = box.getBoundingClientRect();
      const now = link.getBoundingClientRect();
      const inside =
        now.left >= Math.max(edge.left, 0) - 1 &&
        now.right <= Math.min(edge.right, window.innerWidth) + 1;
      box.scrollLeft = before;
      link.blur();
      return inside;
    };
    const hidden: string[] = [];
    for (const link of document.querySelectorAll<HTMLElement>('a[slot="navigation"]')) {
      const name = link.textContent.trim();
      const box = link.getBoundingClientRect();
      if (!link.checkVisibility() || box.width <= 0 || box.height <= 0) {
        hidden.push(`${name} is not drawn`);
        continue;
      }
      let cut = false;
      for (let up = parentOf(link); up; up = parentOf(up)) {
        if (up === document.documentElement || up === document.body) break;
        const style = getComputedStyle(up);
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const edge = up.getBoundingClientRect();
        if (box.left < edge.left - 1 || box.right > edge.right + 1) {
          if (!reachedByScrolling(link, up, style))
            hidden.push(`${name} is cut by ${up.localName}`);
          // What a box cuts off is judged by that box, not by the window it may lie past.
          cut = true;
          break;
        }
      }
      if (!cut && (box.left < -0.5 || box.right > window.innerWidth + 0.5)) {
        hidden.push(`${name} is past the window`);
      }
    }
    if (menu) {
      menu.click();
      await frames(false);
    }
    return hidden;
  });
}

async function look(page: Page, layout: string, ux: string): Promise<void> {
  await page.evaluate(
    (attributes) => {
      for (const [name, value] of Object.entries(attributes)) {
        document.documentElement.setAttribute(`data-${name}`, value);
      }
    },
    { layout, ux },
  );
}

for (const engine of ENGINES) {
  for (const layout of LAYOUTS) {
    test(`${layout}${engine.name}: every link of the navigation is reachable, in every UX mode from 320 to 2560px`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/components/");
      await hydrated(page, "site-content-page");
      if (engine.strip) await engine.strip(page);
      const problems: string[] = [];
      for (const ux of UX_MODES) {
        await look(page, layout, ux);
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await settled(page);
          for (const link of await hiddenLinks(page)) {
            problems.push(`${ux} at ${String(width)}px: ${link}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  }
}

test("top-bar: no width from 1000 to 2560px hides a link of the navigation, in any UX mode", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/components/");
  await hydrated(page, "site-content-page");
  const problems: string[] = [];
  for (const ux of UX_MODES) {
    await look(page, "top-bar", ux);
    for (let width = 1000; width <= 2560; width += 20) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      for (const link of await hiddenLinks(page)) {
        problems.push(`${ux} at ${String(width)}px: ${link}`);
      }
    }
  }
  expect(problems).toEqual([]);
});

test("top-bar: a navigation that clips its links without scrolling hides them, however a focus moves it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1152, height: 900 });
  await page.goto("/components/");
  await hydrated(page, "site-content-page");
  await look(page, "top-bar", "focus");
  await settled(page);
  expect(await hiddenLinks(page), "the navigation scrolls, and says so").toEqual([]);
  // A box that is hidden is scrolled by a focus too, though no visitor can scroll it.
  await page.evaluate(() => {
    const navigation = document
      .querySelector("idg-layout")
      ?.shadowRoot?.querySelector<HTMLElement>('[part="navigation"]');
    if (navigation) navigation.style.overflow = "hidden";
  });
  await settled(page);
  expect((await hiddenLinks(page)).length, "the links it clips are hidden").toBeGreaterThan(0);
});
