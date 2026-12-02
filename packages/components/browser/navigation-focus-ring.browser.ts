import type { Page } from "@playwright/test";
import { LAYOUTS, UX_MODES } from "./axes";
import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";

// The ring of a focused link is drawn whole: no box that clips or scrolls the navigation cuts it, on
// the first link and the last as on the ones between, whichever way the page reads. A ring cut to
// one bracket at the end of a scrolled bar is not a ring. Nor is one the window's edge cuts.

const LOOKS = ["comfortable", "focus"] as const;
const EXTRA_LINKS = 20;

async function addLinks(page: Page, count: number) {
  await page.evaluate((many) => {
    const host = document.getElementById("shell");
    for (let index = 0; index < many; index += 1) {
      const link = document.createElement("a");
      link.slot = "navigation";
      link.href = `#more-${String(index)}`;
      link.textContent = `Another section ${String(index)}`;
      host?.append(link);
    }
  }, count);
  await frames(page, 3);
}

/** Opens the menu where the layout keeps the navigation behind one. */
async function opened(page: Page): Promise<void> {
  const toggle = page.locator("#shell").locator('[part="toggle"]');
  if (await toggle.isVisible()) {
    await toggle.click();
    await frames(page, 6);
  }
}

/**
 * The sides of a link's ring that a box clipping or scrolling it cuts off, with the link focused
 * by the keyboard, as a visitor reaches it: none when the ring lies whole inside every such box.
 */
async function cutSides(page: Page, which: "first" | "last"): Promise<string[]> {
  await page.evaluate((target) => {
    const links = [...document.querySelectorAll<HTMLElement>('a[slot="navigation"]')];
    const link = target === "first" ? links[0] : links.at(-1);
    link?.setAttribute("data-ring-target", "");
    // The page's own first control comes first, so the keyboard walks to the link from there.
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.focus();
  }, which);
  for (let presses = 0; presses < 80; presses += 1) {
    await page.keyboard.press("Tab");
    const reached = await page.evaluate(
      () => document.activeElement?.hasAttribute("data-ring-target") === true,
    );
    if (reached) break;
  }
  await frames(page, 2);
  return page.evaluate(() => {
    const link = document.activeElement;
    if (!link?.hasAttribute("data-ring-target")) return ["the link was not reached"];
    link.removeAttribute("data-ring-target");
    const style = getComputedStyle(link);
    const room = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    if (!(room > 0)) return ["the link has no ring drawn outside it"];
    const box = link.getBoundingClientRect();
    const ring = {
      left: box.left - room,
      right: box.right + room,
      top: box.top - room,
      bottom: box.bottom + room,
    };
    const parentOf = (node: Element): Element | null => {
      if (node.assignedSlot) return node.assignedSlot;
      const parent = node.parentNode;
      return parent instanceof ShadowRoot ? parent.host : (parent as Element | null);
    };
    const cut = new Set<string>();
    for (let up = parentOf(link); up; up = parentOf(up)) {
      if (up === document.documentElement) break;
      const { overflowX, overflowY } = getComputedStyle(up);
      if (overflowX === "visible" && overflowY === "visible") continue;
      const edge = up.getBoundingClientRect();
      const inside = {
        left: edge.left + up.clientLeft,
        right: edge.left + up.clientLeft + up.clientWidth,
        top: edge.top + up.clientTop,
        bottom: edge.top + up.clientTop + up.clientHeight,
      };
      const where = up.getAttribute("part") ?? up.localName;
      if (overflowX !== "visible") {
        if (ring.left < inside.left - 0.5) cut.add(`left by ${where}`);
        if (ring.right > inside.right + 0.5) cut.add(`right by ${where}`);
      }
      if (overflowY !== "visible") {
        if (ring.top < inside.top - 0.5) cut.add(`top by ${where}`);
        if (ring.bottom > inside.bottom + 0.5) cut.add(`bottom by ${where}`);
      }
    }
    // The window is a box that cuts too: a ring drawn past its edge is not seen whole.
    if (ring.left < -0.5) cut.add("left by the window");
    if (ring.right > document.documentElement.clientWidth + 0.5) cut.add("right by the window");
    if (ring.top < -0.5) cut.add("top by the window");
    if (ring.bottom > window.innerHeight + 0.5) cut.add("bottom by the window");
    return [...cut];
  });
}

for (const direction of ["ltr", "rtl"] as const) {
  for (const layout of LAYOUTS) {
    test(`${layout}, reading ${direction}: the ring of the first and last link is not cut`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const problems: string[] = [];
      for (const ux of LOOKS.filter((look) => UX_MODES.includes(look))) {
        for (const links of ["the fixture's", "many"] as const) {
          await openShell(page, { layout, ux, direction });
          if (links === "many") await addLinks(page, EXTRA_LINKS);
          await opened(page);
          for (const which of ["first", "last"] as const) {
            for (const side of await cutSides(page, which)) {
              problems.push(`${ux}, ${links} links, the ${which} link, ${side}`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
    });
  }
}
