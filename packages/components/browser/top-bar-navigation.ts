import type { Page } from "@playwright/test";
import { frames } from "./layout-shell-page";

/** Makes the fixture's navigation hold exactly this many links, by taking some away or adding some. */
export async function setLinkCount(page: Page, count: number): Promise<void> {
  await page.evaluate((wanted) => {
    const host = document.getElementById("shell");
    if (!host) throw new Error("missing");
    const links = [...host.querySelectorAll<HTMLAnchorElement>(':scope > [slot="navigation"]')];
    for (const link of links.slice(wanted)) link.remove();
    for (let index = links.length; index < wanted; index += 1) {
      const link = document.createElement("a");
      link.slot = "navigation";
      link.href = `#more-${String(index)}`;
      link.textContent = `Page ${String(index)}`;
      host.append(link);
    }
  }, count);
  await frames(page, 3);
}

export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface Bar {
  readonly links: readonly Box[];
  readonly navigation: Box;
  readonly brand: Box;
  readonly actions: Box;
  /** How far the navigation's content reaches past its box, on each axis. */
  readonly scrollsAcross: number;
  readonly scrollsAlong: number;
  /** The gap the bar keeps between the navigation and the brand and actions, at least. */
  readonly least: number;
  /** The height of the bar, and the height the layout gives a bar of one row. */
  readonly height: number;
  readonly barSize: number;
  /** The sides of each link's box that a box clipping or scrolling it cuts off. */
  readonly cut: readonly string[];
  /** The bar's own box, and the top of the page's regions under it. */
  readonly header: Box;
  readonly pageTop: number;
  /** How far a focus ring is drawn outside the box of a link. */
  readonly ring: number;
  /** The navigation, or the bar, clips or scrolls what it holds, on either axis. */
  readonly clips: readonly string[];
}

/** What the bar draws now: the box of every link, the brand and the actions, and what clips or scrolls. */
export function inspectBar(page: Page): Promise<Bar> {
  return page.locator("#shell").evaluate((host) => {
    const root = host.shadowRoot;
    const part = (name: string) => root?.querySelector<HTMLElement>(`[part="${name}"]`);
    const navigation = part("navigation");
    const brand = part("brand");
    const actions = part("actions");
    const shell = root?.querySelector<HTMLElement>(".shell");
    if (!navigation || !brand || !actions || !shell) throw new Error("the layout has no bar");
    const boxOf = (element: Element): Box => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    const probe = document.createElement("span");
    probe.style.position = "absolute";
    probe.style.display = "block";
    probe.style.inlineSize = "var(--_gap)";
    probe.style.blockSize = "var(--_bar)";
    shell.append(probe);
    const least = probe.getBoundingClientRect().width;
    const barSize = probe.getBoundingClientRect().height;
    probe.style.inlineSize = "calc(var(--_ring-width) + var(--idg-focus-ring-offset))";
    const ring = probe.getBoundingClientRect().width;
    probe.remove();
    const header = root?.querySelector<HTMLElement>('[part="header"]');
    const page = root?.querySelector<HTMLElement>(".page");
    if (!header || !page) throw new Error("the layout has no bar");
    const clips = [navigation, header].flatMap((element) => {
      const { overflowX, overflowY } = getComputedStyle(element);
      return overflowX === "visible" && overflowY === "visible"
        ? []
        : [
            `${element.getAttribute("part") ?? element.localName} has overflow ${overflowX} ${overflowY}`,
          ];
    });
    const parentOf = (node: Element): Element | null => {
      if (node.assignedSlot) return node.assignedSlot;
      const parent = node.parentNode;
      return parent instanceof ShadowRoot ? parent.host : (parent as Element | null);
    };
    const links = [...host.querySelectorAll<HTMLElement>(':scope > [slot="navigation"]')].filter(
      (link) => link.checkVisibility(),
    );
    const cut = new Set<string>();
    for (const link of links) {
      const box = link.getBoundingClientRect();
      for (let up = parentOf(link); up; up = parentOf(up)) {
        if (up === document.documentElement) break;
        const { overflowX, overflowY } = getComputedStyle(up);
        if (overflowX === "visible" && overflowY === "visible") continue;
        const edge = up.getBoundingClientRect();
        const where = up.getAttribute("part") ?? up.localName;
        const left = edge.left + up.clientLeft;
        const top = edge.top + up.clientTop;
        if (box.left < left - 0.5 || box.right > left + up.clientWidth + 0.5) {
          cut.add(`${link.textContent} cut across by ${where}`);
        }
        if (box.top < top - 0.5 || box.bottom > top + up.clientHeight + 0.5) {
          cut.add(`${link.textContent} cut down by ${where}`);
        }
      }
    }
    return {
      links: links.map(boxOf),
      navigation: boxOf(navigation),
      brand: boxOf(brand),
      actions: boxOf(actions),
      scrollsAcross: navigation.scrollWidth - navigation.clientWidth,
      scrollsAlong: navigation.scrollHeight - navigation.clientHeight,
      least,
      height: header.getBoundingClientRect().height,
      barSize,
      cut: [...cut],
      header: boxOf(header),
      pageTop: page.getBoundingClientRect().top,
      ring,
      clips,
    };
  });
}

/** The rows the links stand in, top to bottom, each the links that share a top. */
export function rowsOf(bar: Bar): Box[][] {
  const rows = new Map<number, Box[]>();
  for (const link of bar.links) {
    const key = Math.round(link.top);
    rows.set(key, [...(rows.get(key) ?? []), link]);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
}

/** The space beside the links of a row inside the navigation's box, at its start and at its end. */
export function marginsOf(bar: Bar, row: readonly Box[]): { left: number; right: number } {
  return {
    left: Math.min(...row.map((link) => link.left)) - bar.navigation.left,
    right: bar.navigation.right - Math.max(...row.map((link) => link.right)),
  };
}

/**
 * The room between the links and the brand and actions beside them, on the left and on the right:
 * from the box of the one that stands at that side to the nearest link of any row.
 */
export function gapsOf(bar: Bar): { left: number; right: number } {
  const [first, second] =
    bar.brand.left < bar.actions.left ? [bar.brand, bar.actions] : [bar.actions, bar.brand];
  return {
    left: Math.min(...bar.links.map((link) => link.left)) - first.right,
    right: second.left - Math.max(...bar.links.map((link) => link.right)),
  };
}
