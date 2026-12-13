import type { Frame, Page } from "@playwright/test";
import { expect } from "./fixtures";
import { hydrated } from "./pages";
import { FRAME_PATH } from "./sandbox-page";

// What the compare view's browser suites share: opening the sandbox compared, its two frames, the
// look each frame's document is drawn in, and the heights the page gives them.

/** The axes and the scheme, as a frame's root carries them. */
export const AXES = ["theme", "design", "layout", "ux", "scheme"] as const;

/** A frame's root look: each axis's attribute, or null where it has none (the system's scheme). */
export type RootLook = Record<(typeof AXES)[number], string | null>;

/** The frame of the stage at an index (0 the first, 1 the second), once it has its document. */
export async function frameAt(page: Page, index: number): Promise<Frame> {
  const element = page.locator("iframe.sandbox-frame").nth(index);
  await expect(element).toHaveAttribute("src", FRAME_PATH);
  const frame = await (await element.elementHandle()).contentFrame();
  if (frame === null) throw new Error(`no frame at ${String(index)}`);
  await expect.poll(() => frame.url()).toMatch(/\/sandbox\/frame\/$/);
  return frame;
}

/** Opens the sandbox at an address that compares, and waits until both frames have drawn. */
export async function openCompared(page: Page, address: string): Promise<[Frame, Frame]> {
  await page.goto(address);
  await hydrated(page, "site-sandbox-page");
  await expect(page.locator(".sandbox-stage.is-shown")).toHaveCount(2);
  return [await frameAt(page, 0), await frameAt(page, 1)];
}

/** The look a document's root is drawn in: the page's own, or a frame's. */
export function rootLook(target: Page | Frame): Promise<RootLook> {
  return target.evaluate(
    (axes) =>
      Object.fromEntries(
        axes.map((axis) => [axis, document.documentElement.getAttribute(`data-${axis}`)]),
      ) as RootLook,
    [...AXES],
  );
}

/** Waits until neither stage is being measured, the frames brought into view to be laid out. */
export async function bothMeasured(page: Page): Promise<void> {
  for (const stage of await page.locator(".sandbox-stage").all()) {
    await stage.scrollIntoViewIfNeeded();
  }
  await expect(page.locator(".sandbox-stage.is-measuring")).toHaveCount(0);
}

/** Opens a bar (`.sandbox-bar`, or the second's `.sandbox-bar-second`) if it is closed. */
export async function openBar(page: Page, bar: ".sandbox-bar" | ".sandbox-bar-second") {
  const details = page.locator(`details${bar}`);
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await details.locator("> summary").click();
  }
  await expect(details).toHaveAttribute("open", "");
}

/**
 * The renders a frame is sent from now on, counted in that frame's own window, by its number:
 * `renders(frame)` reads them back.
 */
export async function countRenders(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const seen: number[] = [];
    Object.assign(window, { rendersSeen: seen });
    window.addEventListener("message", (event) => {
      const data = event.data as { type?: unknown; draw?: unknown };
      if (data.type === "render") seen.push(Number(data.draw));
    });
  });
}

export function renders(frame: Frame): Promise<number[]> {
  return frame.evaluate(() => (window as unknown as { rendersSeen: number[] }).rendersSeen);
}

/**
 * Posts well-formed messages of the protocol to the page from a window, each as a frame would send
 * it: heights of every number from 0 to 63, far past the most, a refusal, an event of the component
 * and `ready`, which asks the page for the state.
 */
export function postAsAFrame(from: Frame, tag: string, eventName: string): Promise<void> {
  return from.evaluate(
    ([component, name]) => {
      const envelope = { protocol: "idg-sandbox", version: 2 };
      for (let draw = 0; draw < 64; draw += 1) {
        parent.postMessage({ ...envelope, type: "size", height: 4000, viewport: 4000, draw }, "*");
      }
      parent.postMessage({ ...envelope, type: "rendered", tag: component }, "*");
      parent.postMessage({ ...envelope, type: "refused", reason: "malformed" }, "*");
      parent.postMessage(
        { ...envelope, type: "event", tag: component, name, detail: "posted by a test" },
        "*",
      );
      parent.postMessage({ ...envelope, type: "ready" }, "*");
    },
    [tag, eventName] as const,
  );
}
