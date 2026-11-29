import type { Page } from "@playwright/test";
import { applyAxes, LAYOUTS } from "./axes";
import { expect } from "./fixtures";

export const SHELL_PAGE = "/fixtures/layout-shell.html";

export type Layout = (typeof LAYOUTS)[number];

const TAGS = ["idg-layout", "idg-button", "idg-card", "idg-grid", "idg-table", "idg-icon"];

export interface OpenOptions {
  width?: number;
  height?: number;
  layout?: string;
  ux?: string;
  direction?: "ltr" | "rtl";
  /** A share of the root font size, such as `200%`, set through the style object the policy allows. */
  fontSize?: string;
}

/**
 * The window the fixture opens in: wide enough for the top bar to hold its navigation, which it does
 * from 72 times the text size, 1296px at the largest the comfortable mode draws it.
 */
export const DEFAULT_WIDTH = 1440;

/** Opens the shell fixture and waits until every component on it has hydrated. */
export async function openShell(page: Page, options: OpenOptions = {}): Promise<void> {
  await page.setViewportSize({
    width: options.width ?? DEFAULT_WIDTH,
    height: options.height ?? 800,
  });
  await page.goto(SHELL_PAGE);
  await expect(page.locator(TAGS.map((tag) => `${tag}:not(.hydrated)`).join(", "))).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(
    ({ direction, fontSize }) => {
      if (direction) document.documentElement.setAttribute("dir", direction);
      if (fontSize) document.documentElement.style.fontSize = fontSize;
    },
    { direction: options.direction, fontSize: options.fontSize },
  );
  if (options.layout !== undefined || options.ux !== undefined) {
    await applyAxes(page, { layout: options.layout, ux: options.ux });
  }
  await frames(page);
}

/** Lets the page render twice, so what a script scheduled for the next frame has run. */
export function frames(page: Page, count = 2): Promise<void> {
  return page.evaluate(async (times) => {
    for (let index = 0; index < times; index += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }, count);
}

export const REGION_NAMES = [
  "skip",
  "brand",
  "toggle",
  "navigation",
  "actions",
  "hero",
  "main",
  "aside",
  "footer",
] as const;

export type RegionName = (typeof REGION_NAMES)[number];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
  /** Whether it is drawn at all: it has a box and no ancestor hides it. */
  shown: boolean;
}

export type Regions = Record<RegionName, Rect>;

/** The box of every region of the shell, in page coordinates, so a scrolled page reads the same. */
export function regions(page: Page): Promise<Regions> {
  return page.locator("#shell").evaluate((host, names) => {
    const result: Record<string, unknown> = {};
    for (const name of names) {
      const element = host.shadowRoot?.querySelector<HTMLElement>(`[part="${name}"]`);
      if (!element) throw new Error(`no ${name} part`);
      const box = element.getBoundingClientRect();
      const x = box.x + window.scrollX;
      const y = box.y + window.scrollY;
      result[name] = {
        x,
        y,
        width: box.width,
        height: box.height,
        right: x + box.width,
        bottom: y + box.height,
        shown: element.checkVisibility() && box.width > 0 && box.height > 0,
      };
    }
    return result as Regions;
  }, REGION_NAMES);
}

/** The box of a light-DOM element of the page, in page coordinates. */
export function boxOfSlotted(page: Page, selector: string): Promise<Rect> {
  return page.locator(selector).evaluate((element) => {
    const box = element.getBoundingClientRect();
    const x = box.x + window.scrollX;
    const y = box.y + window.scrollY;
    return {
      x,
      y,
      width: box.width,
      height: box.height,
      right: x + box.width,
      bottom: y + box.height,
      shown: element.checkVisibility() && box.width > 0 && box.height > 0,
    };
  });
}

/** The computed value of a property on one of the shell's own parts. */
export function partStyle(page: Page, part: string, property: string): Promise<string> {
  return page.locator("#shell").evaluate(
    (host, [name, key]) => {
      const element = host.shadowRoot?.querySelector(`[part="${String(name)}"]`);
      if (!element) throw new Error(`no ${String(name)} part`);
      return getComputedStyle(element).getPropertyValue(String(key));
    },
    [part, property],
  );
}

/** The distance from the top of the window to one of the shell's own parts, rounded. */
export function partTop(page: Page, part: string): Promise<number> {
  return page.locator("#shell").evaluate((host, name) => {
    const element = host.shadowRoot?.querySelector(`[part="${name}"]`);
    if (!element) throw new Error(`no ${name} part`);
    return Math.round(element.getBoundingClientRect().top);
  }, part);
}

export function setLayout(page: Page, layout: string): Promise<void> {
  return page.evaluate((next) => {
    document.documentElement.dataset.layout = next;
  }, layout);
}

/** Resizes the shell's own container, so a test can tell the container from the viewport. */
export function setShellWidth(page: Page, width: string): Promise<void> {
  return page.locator("#shell").evaluate((host, value) => {
    host.style.inlineSize = value;
  }, width);
}

export interface FocusInfo {
  /** The region of the shell that has focus: a slot name, a control of the shell, or `outside`. */
  region: string;
  /** The id of the focused element when it has one, else its tag. */
  id: string;
}

/**
 * Where focus is, looking through shadow roots. An element of the page is placed by the slot its
 * ancestor under the shell is assigned to, and a control in the shell's own tree by its part.
 */
export function focusInfo(page: Page): Promise<FocusInfo> {
  return page.evaluate(() => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (!active || active === document.body || active === document.documentElement) {
      return { region: "none", id: "" };
    }
    const shell = document.getElementById("shell");
    const id = active.id || active.tagName.toLowerCase();
    // Climb out of shadow roots until the element is a child of the shell or one of its own parts.
    let current: Element | null = active;
    while (current && current.parentElement !== shell) {
      const root: Node = current.getRootNode();
      if (root instanceof ShadowRoot && root.host === shell) {
        const part = current.closest("[part]")?.getAttribute("part") ?? "";
        return { region: part, id };
      }
      current = current.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    if (!current) return { region: "outside", id };
    return { region: current.getAttribute("slot") ?? "main", id };
  });
}

export interface Stop extends FocusInfo {
  rect: Rect;
}

/**
 * Presses Tab from the top of the page until focus comes back round or leaves the document, and
 * returns every stop with its box measured at the top of the page, where a layout's own placement
 * shows and a pinned bar has not moved.
 */
export async function tabStops(page: Page, limit = 90): Promise<Stop[]> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    (document.activeElement as HTMLElement | null)?.blur();
    (window as unknown as { __stops: Element[] }).__stops = [];
  });
  const stops: FocusInfo[] = [];
  for (let index = 0; index < limit; index += 1) {
    await page.keyboard.press("Tab");
    const info = await focusInfo(page);
    if (info.region === "none") break;
    const first = stops[0];
    if (first?.id === info.id && first.region === info.region) break;
    stops.push(info);
    await page.evaluate(() => {
      let active: Element | null = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      if (active) (window as unknown as { __stops: Element[] }).__stops.push(active);
    });
  }
  const rects = await page.evaluate(() => {
    window.scrollTo(0, 0);
    return (window as unknown as { __stops: Element[] }).__stops.map((element) => {
      const box = element.getBoundingClientRect();
      return {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        right: box.right,
        bottom: box.bottom,
        shown: box.width > 0 && box.height > 0,
      };
    });
  });
  return stops.map((info, index) => ({ ...info, rect: rects[index] as Rect }));
}
