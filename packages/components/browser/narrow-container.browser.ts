import type { Page } from "@playwright/test";
import { UX_MODES, applyAxes } from "./axes";
import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";
import { withoutCalcSize } from "./without-calc-size";
import { withoutStyleQueries } from "./without-style-queries";

// A toast, the region a page shows toasts in, vertical tabs, a switch, a checkbox and a button are placed in boxes a page gives
// them, which on a phone are narrow: a card in a column with the page's own padding is about 230px.
// What a component holds is the component's to keep readable there, in every UX mode, whatever
// the type size and the controls' sizes: no word is broken across lines, and nothing is painted
// outside the component's own box.

const BOX_WIDTHS = [200, 230, 270, 330, 390] as const;
const DESIGNS = ["flat", "pixel", "brutalist", "editorial"] as const;

const ENGINES = [
  { name: "with every feature", strip: undefined },
  { name: "without calc-size()", strip: withoutCalcSize },
  {
    name: "without calc-size() or container style queries",
    strip: async (page: Page) =>
      Math.min(await withoutCalcSize(page), await withoutStyleQueries(page)),
  },
] as const;

async function place(page: Page, width: number): Promise<void> {
  await page.evaluate((box) => {
    document.getElementById("narrow")?.remove();
    const holder = document.createElement("div");
    holder.id = "narrow";
    holder.style.inlineSize = `${String(box)}px`;
    holder.style.display = "grid";
    holder.style.gridTemplateColumns = "minmax(0, 1fr)";
    holder.style.gap = "16px";
    const make = (
      tag: string,
      attributes: Record<string, string>,
      ...children: (Node | string)[]
    ) => {
      const element = document.createElement(tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      element.append(...children);
      return element;
    };
    const banner = () => {
      const element = make("idg-consent-banner", { id: "narrow-banner", placement: "inline" });
      (element as HTMLElement & { consent: unknown }).consent = {
        get: () => ({ state: "unknown", decidedAt: null }),
        grant: () => true,
        deny: () => true,
        reset: () => true,
        onChange: () => () => undefined,
      };
      return element;
    };
    const toast = (id: string, heading: string, description: string, more = {}) =>
      make("idg-toast", { id, heading, description, ...more });
    holder.append(
      make("idg-switch", { id: "narrow-switch" }, "Notifications"),
      make("idg-checkbox", { id: "narrow-checkbox" }, "Subscribe to the newsletter"),
      make("idg-button", { id: "narrow-button" }, "Surprise me"),
      make("idg-variation-switcher", {
        id: "narrow-switcher",
        orientation: "inline",
        axes: "theme,layout",
      }),
      banner(),
      toast("narrow-toast", "Saved", "Your changes are live.", { "action-label": "Undo" }),
      toast("narrow-plain", "Welcome back", "You are signed in."),
      make(
        "idg-toast-region",
        { id: "narrow-region", embedded: "" },
        toast("narrow-in-region", "Welcome back", "You are signed in.", { duration: "0" }),
      ),
      make(
        "idg-tabs",
        { id: "narrow-tabs", orientation: "vertical", label: "Account" },
        make("idg-tab", { value: "account" }, "Account"),
        make("idg-tab", { value: "profile" }, "Profile"),
        make(
          "idg-tab-panel",
          { value: "account" },
          make("p", {}, "Your name and photo, and how you sign in."),
        ),
        make(
          "idg-tab-panel",
          { value: "profile" },
          make("p", {}, "The picture and the words others see."),
        ),
      ),
    );
    document.body.prepend(holder);
  }, width);
  await hydrated(page);
  await settleFrames(page);
}

/** Every word of the component's text that sits on more than one line, shadow roots included. */
function brokenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const broken: string[] = [];
    const visit = (root: Node) => {
      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node instanceof Element) {
          if (node.shadowRoot) visit(node.shadowRoot);
          continue;
        }
        const parent = node.parentElement;
        if (!parent?.checkVisibility()) continue;
        for (const word of (node.textContent ?? "").matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const tops = new Set(
            [...range.getClientRects()]
              .filter((line) => line.width > 0)
              .map((l) => Math.round(l.top)),
          );
          if (tops.size > 1) broken.push(word[0]);
        }
      }
    };
    const holder = document.getElementById("narrow");
    if (holder) visit(holder);
    return broken;
  });
}

/** What a toast draws past its own surface, or past the box the page gave it. */
function spilled(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const holder = document.getElementById("narrow");
    if (!holder) throw new Error("no box");
    const box = holder.getBoundingClientRect();
    for (const toast of holder.querySelectorAll("idg-toast")) {
      const surface = toast.shadowRoot?.querySelector(".toast")?.getBoundingClientRect();
      if (!surface) throw new Error("no surface");
      for (const part of toast.shadowRoot?.querySelectorAll(".icon, .content, .action, .close") ??
        []) {
        const rect = part.getBoundingClientRect();
        if (rect.width === 0) continue;
        if (rect.right > surface.right + 1 || rect.left < surface.left - 1) {
          found.push(`${toast.id || "toast"} ${part.className} past its surface`);
        }
      }
      if (surface.right > box.right + 1) found.push(`${toast.id || "toast"} past its box`);
    }
    const region = holder.querySelector("#narrow-region")?.getBoundingClientRect();
    const inner = holder.querySelector("#narrow-region idg-toast")?.getBoundingClientRect();
    if (region && inner && (inner.bottom > region.bottom + 1 || inner.right > region.right + 1)) {
      found.push("the embedded region's toast is past its host");
    }
    const banner = holder.querySelector("#narrow-banner")?.shadowRoot?.querySelector(".banner");
    for (const part of banner?.querySelectorAll(":scope, .control, button") ?? []) {
      const rect = part.getBoundingClientRect();
      if (rect.right > box.right + 1 || rect.left < box.left - 1) {
        found.push(`the banner's ${part.className || part.localName} is past its box`);
      }
    }
    const tabs = holder.querySelector("#narrow-tabs")?.getBoundingClientRect();
    if (tabs && tabs.right > box.right + 1) found.push("the tabs are past their box");
    return found;
  });
}

for (const engine of ENGINES) {
  test.describe(`a toast, an embedded region and vertical tabs in a narrow box, ${engine.name}`, () => {
    test("keep their words whole and their parts inside themselves, in every design and UX mode", async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto("/fixtures/button.html");
      await hydrated(page);
      const problems: string[] = [];
      for (const [index, width] of BOX_WIDTHS.entries()) {
        await place(page, width);
        // The styles are shared by every element, so once is enough, and a second take-out finds nothing.
        if (engine.strip && index === 0) {
          expect(await engine.strip(page), "taken out").toBeGreaterThan(0);
        }
        for (const design of DESIGNS) {
          for (const ux of UX_MODES) {
            await applyAxes(page, { design, ux });
            await settleFrames(page);
            const where = `${design}/${ux} in ${String(width)}px`;
            for (const word of await brokenWords(page)) problems.push(`${where}: "${word}" broken`);
            for (const what of await spilled(page)) problems.push(`${where}: ${what}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  });
}
