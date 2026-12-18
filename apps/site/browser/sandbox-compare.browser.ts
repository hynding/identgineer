import { createHash } from "node:crypto";
import type { Frame, Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { TOKEN_MANIFEST } from "@identgineer/tokens/manifest";
import { expectNoAxeViolations } from "./accessibility";
import { setBrowserTextSize } from "./identity-demo-page";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { SANDBOX_COMPARE_TAG } from "./parts";
import {
  bothMeasured,
  countRenders,
  frameAt,
  openBar,
  openCompared,
  postAsAFrame,
  renders,
  rootLook,
  type RootLook,
} from "./sandbox-compare-page";
import { RESOLVABLE, shownValues } from "./sandbox-inspect-page";
import { FRAME_PATH, drawn, openSandbox, revealBar } from "./sandbox-page";
import { SERVED_IN_TWO_ORIGIN, serveInTwo } from "./served-in-two";
import { watchPage } from "./watch-page";

/** Every token, with the property that resolves it where it is a colour, a shadow or a gradient. */
const ALL_TOKENS = TOKEN_MANIFEST.flatMap((group) =>
  group.tokens.map(({ name }) => ({
    name,
    property: RESOLVABLE.find((token) => token.name === name)?.property,
  })),
);

// The compare view: the component drawn a second time, in a frame of its own and a second look of
// its own, the same isolated document as the first. The page hears each frame by its window alone,
// sends each only its own look, and keeps the view in the address.

const TAG = { tag: SANDBOX_COMPARE_TAG };

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

const CARD = "/sandbox/#v=1&component=idg-card&prop.heading=Title&slot=Text";
const LOOKS =
  "&preview.theme=tidal&compare=1&compare.theme=ember&compare.design=glass&compare.scheme=dark";

/** The page's own look, with the preview's axes over it: what a frame's root should carry. */
async function expectedLook(page: Page, preview: Partial<RootLook>): Promise<RootLook> {
  const own = await rootLook(page);
  // An axis the page's root does not name is at the registry's default.
  const look = {
    theme: own.theme ?? REGISTRY.theme.defaultId,
    design: own.design ?? REGISTRY.design.defaultId,
    layout: own.layout ?? REGISTRY.layout.defaultId,
    ux: own.ux ?? REGISTRY.ux.defaultId,
    scheme: own.scheme ?? REGISTRY.scheme.defaultId,
    ...preview,
  };
  // The system's scheme is drawn as no attribute.
  return { ...look, scheme: look.scheme === "system" ? null : look.scheme };
}

const toggle = (page: Page) => page.locator(".sandbox-compare-toggle");
const secondChoice = (page: Page, name: string) =>
  page.getByRole("combobox", { name: `Second ${name}`, exact: true });

test.describe("the compare view's two frames", () => {
  test(
    "draw the same component, with the same properties and content, each in its own look",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const [first, second] = await openCompared(page, `${CARD}${LOOKS}`);
      const markup = await drawn(first);
      expect(markup).toBe('<idg-card heading="Title" variant="plain" padding="md">Text</idg-card>');
      expect(await drawn(second)).toBe(markup);
      expect(await rootLook(first)).toEqual(await expectedLook(page, { theme: "tidal" }));
      expect(await rootLook(second)).toEqual(
        await expectedLook(page, { theme: "ember", design: "glass", scheme: "dark" }),
      );
      await expect(page.locator("iframe.sandbox-frame")).toHaveCount(2);
      for (const frame of await page.locator("iframe.sandbox-frame").all()) {
        await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
      }
      await expect(page.locator("iframe.sandbox-frame").nth(1)).toHaveAttribute(
        "title",
        "Preview of idg-card, second look",
      );
    },
  );

  test("both draw a property changed, and content typed, at once", TAG, async ({ page }) => {
    const [first, second] = await openCompared(page, `${CARD}${LOOKS}`);
    await page.getByRole("textbox", { name: "heading", exact: true }).fill("Other");
    await page.getByRole("textbox", { name: "Default slot", exact: true }).fill("More text");
    const expected = '<idg-card heading="Other" variant="plain" padding="md">More text</idg-card>';
    await expect.poll(() => drawn(first)).toBe(expected);
    await expect.poll(() => drawn(second)).toBe(expected);
  });

  test(
    "follow the page's own look where they set nothing, and each a change of the other's bar not at all",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const [first, second] = await openCompared(page, `${CARD}&compare=1`);
      await countRenders(first);
      await countRenders(second);
      expect(await rootLook(second)).toEqual(await expectedLook(page, {}));
      await openBar(page, ".sandbox-bar-second");
      await secondChoice(page, "theme").selectOption("citrus");
      await expect
        .poll(() => rootLook(second))
        .toEqual(await expectedLook(page, { theme: "citrus" }));
      expect(await rootLook(first)).toEqual(await expectedLook(page, {}));
      expect(await renders(first)).toEqual([]);
      await revealBar(page);
      await page
        .getByRole("combobox", { name: "Preview theme", exact: true })
        .selectOption("ember");
      await expect
        .poll(() => rootLook(first))
        .toEqual(await expectedLook(page, { theme: "ember" }));
      expect(await rootLook(second)).toEqual(await expectedLook(page, { theme: "citrus" }));
      expect((await renders(second)).length).toBe(1);
    },
  );

  test(
    "are given the one width chosen, the second's window that wide too",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const [first, second] = await openCompared(page, `${CARD}&preview.width=390&compare=1`);
      await bothMeasured(page);
      expect(await first.evaluate(() => window.innerWidth)).toBe(390);
      expect(await second.evaluate(() => window.innerWidth)).toBe(390);
    },
  );

  test("log each frame's events with the side they came from", TAG, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const [first, second] = await openCompared(
      page,
      "/sandbox/#v=1&component=idg-checkbox&compare=1&compare.theme=ember",
    );
    await bothMeasured(page);
    await expect(page.locator(".sandbox-log")).toHaveText("No events yet.");
    // Unchecked as the address leaves it: ticked in the second frame, then the first, then the
    // second's unticked again.
    await second.locator("idg-checkbox").click();
    await expect(page.locator(".sandbox-log li")).toHaveText([
      'Second look: idgChange {"checked": true, "value": "on"}',
    ]);
    await first.locator("idg-checkbox").click();
    await second.locator("idg-checkbox").click();
    await expect(page.locator(".sandbox-log li")).toHaveText([
      'Second look: idgChange {"checked": true, "value": "on"}',
      'First look: idgChange {"checked": true, "value": "on"}',
      'Second look: idgChange {"checked": false, "value": "on"}',
    ]);
  });

  // Each look keeps its own fifty, so a busy side does not push the other's out (issue 86, 133-3).
  test("keep the last fifty events of each look, however busy the other", TAG, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const [first, second] = await openCompared(
      page,
      "/sandbox/#v=1&component=idg-checkbox&compare=1&compare.theme=ember",
    );
    await bothMeasured(page);
    await second.locator("idg-checkbox").click();
    await first.evaluate(() => {
      const checkbox = document.querySelector("idg-checkbox");
      for (let index = 0; index < 60; index += 1) {
        checkbox?.dispatchEvent(new CustomEvent("idgChange", { detail: index }));
      }
    });
    await expect(page.locator(".sandbox-log li").last()).toHaveText("First look: idgChange 59");
    const items = await page.locator(".sandbox-log li").allTextContents();
    expect(items.filter((item) => item.startsWith("First look: "))).toHaveLength(50);
    expect(items.filter((item) => item.startsWith("Second look: "))).toEqual([
      'Second look: idgChange {"checked": true, "value": "on"}',
    ]);
    expect(items[0]).toBe('Second look: idgChange {"checked": true, "value": "on"}');
    expect(items[1]).toBe("First look: idgChange 10");
  });
});

test.describe("the compare view's messages", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  const address = "/sandbox/#v=1&component=idg-checkbox&compare=1&compare.theme=ember";

  /** What the page shows of both frames: the heights given, the notes, which are shown, and the log. */
  const shownOf = (page: Page) =>
    page.evaluate(() => ({
      heights: [...document.querySelectorAll("iframe.sandbox-frame")].map((frame) =>
        frame.getAttribute("height"),
      ),
      notes: [...document.querySelectorAll(".sandbox-stage-note")].map((note) => note.textContent),
      shown: [...document.querySelectorAll(".sandbox-stage")].map((stage) =>
        stage.classList.contains("is-shown"),
      ),
      log: [...document.querySelectorAll(".sandbox-log li")].map((item) => item.textContent),
    }));

  for (const [from, other] of [
    [1, 0],
    [0, 1],
  ] as const) {
    test(
      `from the ${from === 1 ? "second" : "first"} frame act for that frame alone, never for the other`,
      TAG,
      async ({ page }) => {
        const frames = await openCompared(page, address);
        await bothMeasured(page);
        const sender = frames[from];
        const bystander = frames[other];
        await countRenders(sender);
        await countRenders(bystander);
        const before = await shownOf(page);
        await postAsAFrame(sender, "idg-checkbox", "idgChange");
        const side = from === 1 ? "Second look" : "First look";
        await expect(page.locator(".sandbox-log li")).toHaveText([
          `${side}: idgChange posted by a test`,
        ]);
        // The ready posted last asks for the state again: the sender alone is sent it.
        await expect.poll(() => renders(sender)).toHaveLength(1);
        await page.waitForTimeout(500);
        expect(await renders(bystander)).toEqual([]);
        const after = await shownOf(page);
        expect(after.heights[other]).toBe(before.heights[other]);
        expect(after.notes[other]).toBe(before.notes[other]);
        expect(after.shown[other]).toBe(true);
        expect(after.log).toEqual([`${side}: idgChange posted by a test`]);
        // The sender is drawn and measured again as it asked, to the height its preview needs.
        await bothMeasured(page);
        expect((await shownOf(page)).shown).toEqual([true, true]);
      },
    );
  }

  test(
    "from any other window, a third frame of the same document among them, are not heard at all",
    TAG,
    async ({ page }) => {
      const [first, second] = await openCompared(page, address);
      await bothMeasured(page);
      await countRenders(first);
      await countRenders(second);
      const before = await shownOf(page);
      await page.evaluate((path) => {
        const third = document.createElement("iframe");
        third.setAttribute("sandbox", "allow-scripts");
        third.className = "third-window";
        third.src = path;
        document.body.append(third);
      }, FRAME_PATH);
      const thirdFrame = () =>
        page
          .frames()
          .find((frame) => frame !== first && frame !== second && frame.url().endsWith(FRAME_PATH));
      await expect.poll(thirdFrame).toBeDefined();
      const third = thirdFrame();
      if (third === undefined) throw new Error("no third frame");
      await expect(third.locator("body")).toContainText(
        "Waiting for the sandbox page to say what to draw.",
      );
      await countRenders(third);
      await postAsAFrame(third, "idg-checkbox", "idgChange");
      // And from the page's own window, which is not a frame's.
      await page.evaluate(() => {
        window.postMessage(
          {
            protocol: "idg-sandbox",
            version: 2,
            type: "event",
            tag: "idg-checkbox",
            name: "idgChange",
            detail: "posted by the page",
          },
          "*",
        );
      });
      await page.waitForTimeout(1_000);
      expect(await shownOf(page)).toEqual(before);
      expect(await renders(first)).toEqual([]);
      expect(await renders(second)).toEqual([]);
      // The third frame said it was ready on its own, and then again: it was never sent a state.
      expect(await renders(third)).toEqual([]);
      await expect(third.locator("body")).toContainText(
        "Waiting for the sandbox page to say what to draw.",
      );
    },
  );
});

test.describe("the compare view on and off", () => {
  test(
    "is not drawn, and its frame not fetched, until it is turned on, and is gone once off",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const fetched: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === FRAME_PATH) fetched.push(request.url());
      });
      await openSandbox(page, CARD);
      await page.waitForTimeout(1_000);
      await expect(page.locator("iframe")).toHaveCount(1);
      await expect(page.locator(".sandbox-bar-second")).toHaveCount(0);
      expect(fetched).toHaveLength(1);
      await revealBar(page);
      await toggle(page).click();
      await expect(page.locator(".sandbox-stage.is-shown")).toHaveCount(2);
      expect(fetched).toHaveLength(2);
      expect(new URL(page.url()).hash).toBe(`${new URL(CARD, "http://x").hash}&compare=1`);
      const second = await frameAt(page, 1);
      expect(await drawn(second)).toBe(
        '<idg-card heading="Title" variant="plain" padding="md">Text</idg-card>',
      );
      await toggle(page).click();
      await expect(page.locator("iframe")).toHaveCount(1);
      await expect(page.locator(".sandbox-bar-second")).toHaveCount(0);
      expect(page.frames().filter((frame) => frame.url().endsWith(FRAME_PATH))).toHaveLength(1);
      expect(new URL(page.url()).hash).toBe(new URL(CARD, "http://x").hash);
    },
  );

  test(
    "is said in the address with the second look, which reloading and sharing open as they were",
    TAG,
    async ({ page, browser, baseURL }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(page, CARD);
      const start = new URL(page.url()).hash;
      await revealBar(page);
      await toggle(page).click();
      await expect(page.locator(".sandbox-stage.is-shown")).toHaveCount(2);
      await openBar(page, ".sandbox-bar-second");
      await secondChoice(page, "theme").selectOption("ember");
      await secondChoice(page, "UX mode").selectOption("compact");
      await page
        .getByRole("combobox", { name: "Preview design", exact: true })
        .selectOption("soft");
      const address = new URL(page.url()).hash;
      expect(address).toBe(
        `${start}&preview.design=soft&compare=1&compare.theme=ember&compare.ux=compact`,
      );
      const check = async (target: Page) => {
        await expect(target.locator(".sandbox-stage.is-shown")).toHaveCount(2);
        const [first, second] = [await frameAt(target, 0), await frameAt(target, 1)];
        await expect
          .poll(() => rootLook(first))
          .toEqual(await expectedLook(target, { design: "soft" }));
        await expect
          .poll(() => rootLook(second))
          .toEqual(await expectedLook(target, { theme: "ember", ux: "compact" }));
        await openBar(target, ".sandbox-bar-second");
        await expect(secondChoice(target, "theme")).toHaveValue("ember");
        await expect(secondChoice(target, "UX mode")).toHaveValue("compact");
        await expect(secondChoice(target, "design")).toHaveValue("unset");
        await revealBar(target);
        expect(
          await toggle(target).evaluate((box) => (box as unknown as { checked: boolean }).checked),
        ).toBe(true);
      };
      await page.reload();
      await hydrated(page, "site-sandbox-page");
      expect(new URL(page.url()).hash).toBe(address);
      await check(page);
      const other = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
      const shared = await other.newPage();
      const sharedProblems = await watchPage(shared, baseURL ?? "http://invalid");
      await shared.goto(`/sandbox/${address}`);
      await hydrated(shared, "site-sandbox-page");
      await check(shared);
      await other.close();
      expect(sharedProblems).toEqual([]);
    },
  );

  test("follows the history back and forward", TAG, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const [, second] = await openCompared(page, `${CARD}&compare=1&compare.theme=ember`);
    await page.evaluate(
      (hash) => {
        window.location.hash = hash;
      },
      `${new URL(CARD, "http://x").hash}&compare=1&compare.theme=citrus`,
    );
    await expect
      .poll(() => rootLook(second))
      .toEqual(await expectedLook(page, { theme: "citrus" }));
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, new URL(CARD, "http://x").hash);
    await expect(page.locator("iframe.sandbox-frame")).toHaveCount(1);
    await page.goBack();
    await expect(page.locator(".sandbox-stage.is-shown")).toHaveCount(2);
    const back = await frameAt(page, 1);
    await expect.poll(() => rootLook(back)).toEqual(await expectedLook(page, { theme: "citrus" }));
    await page.goBack();
    await expect.poll(() => rootLook(back)).toEqual(await expectedLook(page, { theme: "ember" }));
    await page.goForward();
    await expect.poll(() => rootLook(back)).toEqual(await expectedLook(page, { theme: "citrus" }));
    await page.goForward();
    await expect(page.locator("iframe.sandbox-frame")).toHaveCount(1);
  });
});

/**
 * Records the boxes each layout shift moved: the element (or the text's), and where it was and is
 * in the window. Kept as the elements themselves, read once the page has settled.
 */
async function recordShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const moved: { element: Element | null; before: number[]; after: number[] }[] = [];
    Object.assign(window, { moved });
    const box = ({ x, y, width, height }: DOMRectReadOnly) => [x, y, width, height].map(Math.round);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          hadRecentInput: boolean;
          sources?: {
            node: Node | null;
            previousRect: DOMRectReadOnly;
            currentRect: DOMRectReadOnly;
          }[];
        };
        if (shift.hadRecentInput) continue;
        for (const { node, previousRect, currentRect } of shift.sources ?? []) {
          moved.push({
            element: node instanceof Element ? node : (node?.parentElement ?? null),
            before: box(previousRect),
            after: box(currentRect),
          });
        }
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

test.describe("the compare view moves nothing", () => {
  interface Size {
    readonly width: number;
    readonly height: number;
  }

  const WINDOWS = [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ] as const;

  /**
   * Every element before the first stage, where the page has it, and every element held to the
   * window, where the window has it, the shell's shadow root's included.
   */
  const above = (page: Page) =>
    page.evaluate(() => {
      const stage = document.querySelector(".sandbox-stage");
      if (stage === null) throw new Error("no stage");
      const boxes: number[][] = [];
      let held = 0;
      const heldToWindow = (element: Element) => {
        for (let up: Element | null = element; up; up = up.parentElement) {
          if (["fixed", "sticky"].includes(getComputedStyle(up).position)) return true;
        }
        return false;
      };
      const measure = (element: Element, fixed: boolean) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        boxes.push(
          fixed ? [left, top, width, height] : [left + scrollX, top + scrollY, width, height],
        );
        if (fixed) held += 1;
      };
      for (const element of document.querySelectorAll("body *")) {
        for (const inside of element.shadowRoot?.querySelectorAll("*") ?? []) {
          if (heldToWindow(inside)) measure(inside, true);
        }
        if (element.contains(stage)) continue;
        if (!(element.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        measure(element, heldToWindow(element));
      }
      boxes.push([held, 0, 0, 0]);
      return boxes;
    });

  for (const size of WINDOWS) {
    test(
      `above the first stage as it is turned on and off, at ${String(size.width)}x${String(size.height)}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize(size);
        await openSandbox(page, CARD);
        await revealBar(page);
        await toggle(page).scrollIntoViewIfNeeded();
        const scrolled = await page.evaluate(() => window.scrollY);
        const off = await above(page);
        expect(off.length).toBeGreaterThan(100);
        expect(off.at(-1)?.[0]).toBeGreaterThan(0);
        await toggle(page).locator("input").dispatchEvent("click");
        await expect(page.locator(".sandbox-stage.is-shown")).toHaveCount(2);
        expect(await above(page)).toEqual(off);
        expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
        await toggle(page).locator("input").dispatchEvent("click");
        await expect(page.locator(".sandbox-stage")).toHaveCount(1);
        expect(await above(page)).toEqual(off);
      },
    );
  }

  // The page's own layout at every window size, and the layouts that narrow the sandbox's column
  // so that the two looks are stacked (a split hero's, a phone's) or keep them side by side.
  const loads: readonly { readonly layout?: string; readonly size: Size }[] = [
    ...[...WINDOWS, { width: 2560, height: 1440 }].map((size) => ({ size })),
    { layout: "split-hero", size: { width: 1024, height: 768 } },
    { layout: "split-hero", size: { width: 1440, height: 900 } },
    { layout: "split-hero", size: { width: 390, height: 844 } },
    { layout: "side-rail", size: { width: 1024, height: 768 } },
    { layout: "side-rail", size: { width: 1440, height: 900 } },
    { layout: "dashboard", size: { width: 1440, height: 900 } },
    { layout: "centered", size: { width: 1920, height: 1080 } },
    { layout: "magazine", size: { width: 1280, height: 800 } },
  ];
  for (const { layout, size } of loads) {
    test(
      `at load with compare=1 in the address, from the preview down, at ${String(size.width)}x${String(size.height)}${layout === undefined ? "" : ` in ${layout}`}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await recordShifts(page);
        await page.setViewportSize(size);
        await openCompared(
          page,
          `/sandbox/${layout === undefined ? "" : `?idg-layout=${layout}`}#v=1&component=idg-button&compare=1&compare.theme=ember`,
        );
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(500);
        // What the compare view could move is the preview and what is under it, and a shift the
        // browser names no element for (a pseudo-element's, or a box replaced since) could be
        // anywhere, so it is kept too.
        const moved = await page.evaluate(() => {
          const preview = document.querySelector(".sandbox-preview");
          if (preview === null) throw new Error("no preview");
          const recorded = (
            window as unknown as {
              moved: { element: Element | null; before: number[]; after: number[] }[];
            }
          ).moved;
          return recorded
            .filter(
              ({ element }) =>
                element === null ||
                preview.contains(element) ||
                (preview.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            )
            .map(({ element, before, after }) => ({
              element: `${element?.localName ?? ""}.${element?.className ?? ""}`,
              before,
              after,
            }));
        });
        expect(moved).toEqual([]);
      },
    );
  }
});

// The panels under the preview (its properties, content and events, and its accessibility notes)
// as a slow connection delivers the page: the browser lays out and paints the document before the
// rest of it has arrived, so each panel must have its place in the grid whatever comes after it,
// and the panels drawn first must not move as the next arrives beside them. The document is sent in
// two parts, split just before the events panel, with the compare view off and on.
test.describe("the panels as the document arrives", () => {
  const EVENTS_PANEL = '<section class="sandbox-panel" aria-labelledby="sandbox-events"';
  test.use({ baseURL: SERVED_IN_TWO_ORIGIN });

  /** The boxes of the panels the page has so far, in the window. */
  const panelBoxes = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll(".sandbox-panels > *")].map((panel) => {
        const { x, y, width } = panel.getBoundingClientRect();
        return [x, y, width].map(Math.round);
      }),
    );

  for (const layout of ["top-bar", "side-rail", "dashboard", "split-hero"] as const) {
    for (const size of [
      { width: 390, height: 844 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
      { width: 2560, height: 1440 },
    ]) {
      for (const compared of [false, true]) {
        test(
          `keep their places in ${layout} at ${String(size.width)}x${String(size.height)}${compared ? ", compared" : ""}`,
          TAG,
          async ({ page }) => {
            test.setTimeout(60_000);
            const served = await serveInTwo("/sandbox/", EVENTS_PANEL);
            try {
              await recordShifts(page);
              await page.setViewportSize(size);
              await page.goto(
                `/sandbox/?idg-layout=${layout}#v=1&component=idg-button${compared ? "&compare=1&compare.theme=ember" : ""}`,
                { waitUntil: "commit" },
              );
              await page.waitForFunction(
                () =>
                  document.querySelector('[aria-labelledby="sandbox-slots"]') !== null &&
                  document.querySelector('[aria-labelledby="sandbox-events"]') === null,
              );
              // Two frames drawn with the first part alone, the second painted.
              await page.evaluate(
                () =>
                  new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  ),
              );
              const before = await panelBoxes(page);
              expect(before).toHaveLength(2);
              expect(await page.evaluate(() => document.readyState)).toBe("loading");
              served.release();
              await hydrated(page, "site-sandbox-page");
              await page.waitForLoadState("load");
              await page.waitForTimeout(300);
              const after = await panelBoxes(page);
              expect(after.length).toBeGreaterThanOrEqual(3);
              expect(after.slice(0, 2)).toEqual(before);
              // And the whole row is the panels': no column is left empty beside them, however
              // wide the row is, as an auto-fit grid of the four had none.
              const reach = await page.evaluate(() => {
                const panels = document.querySelector(".sandbox-panels");
                if (panels === null) throw new Error("no panels");
                const rights = [...panels.children].map(
                  (panel) => panel.getBoundingClientRect().right,
                );
                return {
                  panels: Math.round(Math.max(...rights)),
                  row: Math.round(panels.getBoundingClientRect().right),
                };
              });
              expect(reach.panels).toBe(reach.row);
              const movedPanels = await page.evaluate(() =>
                (
                  window as unknown as {
                    moved: { element: Element | null; before: number[]; after: number[] }[];
                  }
                ).moved
                  .filter(({ element }) => element?.closest(".sandbox-panels") != null)
                  .map(({ element, before, after }) => ({
                    element: element?.getAttribute("aria-labelledby") ?? element?.localName,
                    before,
                    after,
                  })),
              );
              expect(movedPanels).toEqual([]);
            } finally {
              served.release();
              await served.close();
            }
          },
        );
      }
    }
  }
});

// The page's root is marked before the first paint when the address turns the compare view on,
// by a script inlined into the head and allowed by its hash in the page's policy, so that the
// stylesheet holds the second look's place from the first paint; the page keeps the mark equal to
// its state from then on, so that no place is held for a look that is not drawn.
test.describe("the compare mark", () => {
  test.use({ baseURL: SERVED_IN_TWO_ORIGIN });
  const EVENTS_PANEL = '<section class="sandbox-panel" aria-labelledby="sandbox-events"';
  const COMPARED = "#v=1&component=idg-button&compare=1&compare.theme=ember";
  const SINGLE = "#v=1&component=idg-button";
  /** Names no component of the catalogue: the script marks it, the page draws no compare view. */
  const MALFORMED = "#v=1&component=idg-nonsense&compare=1";

  /** Opens the page with the document held before the events panel. */
  async function held(page: Page, hash: string) {
    const served = await serveInTwo("/sandbox/", EVENTS_PANEL);
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`/sandbox/?idg-layout=split-hero${hash}`, { waitUntil: "commit" });
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-labelledby="sandbox-slots"]') !== null &&
        document.querySelector('[aria-labelledby="sandbox-events"]') === null,
    );
    return served;
  }

  /** The mark, the stages drawn, and whether the reserve's two boxes are there. */
  const markOf = (page: Page) =>
    page.evaluate(() => {
      const preview = document.querySelector(".sandbox-preview");
      if (preview === null) throw new Error("no preview");
      const reserve = ["::before", "::after"].map(
        (part) => getComputedStyle(preview, part).content !== "none",
      );
      return {
        marked: document.documentElement.hasAttribute("data-sandbox-compare"),
        stages: preview.querySelectorAll(".sandbox-stage").length,
        reserve,
        // Nothing of the preview below its last stage: no place held for a look not drawn.
        gap: Math.round(
          preview.getBoundingClientRect().bottom -
            ([...preview.querySelectorAll(".sandbox-stage")].at(-1)?.getBoundingClientRect()
              .bottom ?? 0),
        ),
      };
    });

  // The place held is space, not text: assistive technology reads the first stage's note, once,
  // and nothing of the two boxes, until the page draws the second look with its own.
  test(
    "is read by assistive technology as nothing while the place is held",
    TAG,
    async ({ page }) => {
      const served = await held(page, COMPARED);
      try {
        expect((await markOf(page)).reserve).toEqual([true, true]);
        const client = await page.context().newCDPSession(page);
        await client.send("Accessibility.enable");
        const { nodes } = await client.send("Accessibility.getFullAXTree");
        // The tree may list a node twice; each text is counted once, by its id.
        const read = (text: string) =>
          new Set(
            nodes
              .filter(
                (node) =>
                  node.role?.value === "StaticText" &&
                  typeof node.name?.value === "string" &&
                  node.name.value.includes(text),
              )
              .map((node) => node.nodeId),
          ).size;
        expect({ loading: read("Loading the preview"), second: read("Second look") }).toEqual({
          loading: 1,
          second: 0,
        });
      } finally {
        served.release();
        await page.goto("about:blank");
        await served.close();
      }
    },
  );

  for (const [hash, compared, kept] of [
    [COMPARED, true, true],
    [SINGLE, false, false],
    [MALFORMED, true, false],
  ] as const) {
    test(
      `is ${compared ? "" : "not "}on the root at the first paint for ${hash}, and ${kept ? "kept" : "not there"} once the page has hydrated`,
      TAG,
      async ({ page }) => {
        const served = await held(page, hash);
        try {
          expect(await markOf(page)).toEqual({
            marked: compared,
            stages: 1,
            reserve: [compared, compared],
            gap: compared ? (expect.any(Number) as unknown as number) : 0,
          });
          served.release();
          await hydrated(page, "site-sandbox-page");
          await expect(page.locator(".sandbox-stage")).toHaveCount(kept ? 2 : 1);
          expect(await markOf(page)).toEqual({
            marked: kept,
            stages: kept ? 2 : 1,
            reserve: [false, false],
            gap: 0,
          });
        } finally {
          served.release();
          await served.close();
        }
      },
    );
  }

  for (const [from, to] of [
    [COMPARED, SINGLE],
    [SINGLE, COMPARED],
  ] as const) {
    test(
      `follows an address changed before the page hydrates, from ${from} to ${to}`,
      TAG,
      async ({ page }) => {
        const served = await held(page, from);
        try {
          await page.evaluate((hash) => {
            history.replaceState(null, "", hash);
          }, to);
          served.release();
          await hydrated(page, "site-sandbox-page");
          const comparing = to === COMPARED;
          await expect(page.locator(".sandbox-stage")).toHaveCount(comparing ? 2 : 1);
          expect(await markOf(page)).toEqual({
            marked: comparing,
            stages: comparing ? 2 : 1,
            reserve: [false, false],
            gap: 0,
          });
        } finally {
          served.release();
          await served.close();
        }
      },
    );
  }

  test("follows the switch, the address, and back and forward", TAG, async ({ page }) => {
    const served = await serveInTwo("/sandbox/", EVENTS_PANEL);
    served.release();
    try {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto(`/sandbox/?idg-layout=split-hero${SINGLE}`);
      await hydrated(page, "site-sandbox-page");
      const expectMark = async (comparing: boolean) => {
        await expect(page.locator(".sandbox-stage")).toHaveCount(comparing ? 2 : 1);
        expect(await markOf(page)).toEqual({
          marked: comparing,
          stages: comparing ? 2 : 1,
          reserve: [false, false],
          gap: 0,
        });
      };
      await expectMark(false);
      await page.evaluate((hash) => {
        window.location.hash = hash;
      }, COMPARED);
      await expectMark(true);
      await page.goBack();
      await expectMark(false);
      await page.goForward();
      await expectMark(true);
      await revealBar(page);
      await toggle(page).locator("input").dispatchEvent("click");
      await expectMark(false);
      await toggle(page).locator("input").dispatchEvent("click");
      await expectMark(true);
    } finally {
      await served.close();
    }
  });

  /** A script of another text than the page's own, which the page's policies must refuse. */
  const INJECTED = 'document.documentElement.setAttribute("data-injected","")';

  test(
    "is set by the page's own script alone: an inline script of any other text is refused",
    TAG,
    async ({ browser }) => {
      // A page of its own, outside the suite's fixture, which fails a test on the violation this
      // test causes on purpose.
      const served = await serveInTwo("/sandbox/", EVENTS_PANEL);
      served.release();
      const context = await browser.newContext({ baseURL: SERVED_IN_TWO_ORIGIN });
      try {
        const page = await context.newPage();
        const problems = await watchPage(page, SERVED_IN_TWO_ORIGIN);
        let scriptSources = "";
        await page.route("**/sandbox/?*", async (route) => {
          const answer = await route.fetch();
          scriptSources =
            (answer.headers()["content-security-policy"] ?? "")
              .split("; ")
              .find((directive) => directive.startsWith("script-src ")) ?? "";
          const html = (await answer.text()).replace(
            "<title>",
            `<script>${INJECTED}</script><title>`,
          );
          await route.fulfill({ response: answer, body: html });
        });
        await page.goto(`/sandbox/?idg-layout=split-hero${COMPARED}`);
        await hydrated(page, "site-sandbox-page");
        expect(
          await page.evaluate(() => ({
            marked: document.documentElement.hasAttribute("data-sandbox-compare"),
            injected: document.documentElement.hasAttribute("data-injected"),
          })),
        ).toEqual({ marked: true, injected: false });
        // Refused by the policy in the header and by the one the page states, each once.
        // A report names its document without the fragment.
        const inline = `policy violation: script-src-elem inline in ${page.url().split("#")[0] ?? ""}`;
        const said = `console error: Executing inline script violates the following Content Security Policy directive '${scriptSources}'. Either the 'unsafe-inline' keyword, a hash ('sha256-${createHash("sha256").update(INJECTED).digest("base64")}'), or a nonce ('nonce-...') is required to enable inline execution. The action has been blocked.`;
        expect(scriptSources).toMatch(/^script-src 'self' /);
        expect([...problems].sort()).toEqual([said, said, inline, inline].sort());
      } finally {
        await context.close();
        await served.close();
      }
    },
  );
});

// The place the compare mark holds is the second look's exactly, whatever the look and the text
// size: in every design, each UX mode in turn, at 100% and 200% text, with the two looks stacked
// (a phone, a split hero) and side by side, the panels painted before the page hydrates are where
// they are once it has.
test.describe("the place held for the second look", () => {
  test.use({ baseURL: SERVED_IN_TWO_ORIGIN });
  const EVENTS_PANEL = '<section class="sandbox-panel" aria-labelledby="sandbox-events"';
  const PLACES = [
    { layout: "top-bar", width: 390, height: 844 },
    { layout: "split-hero", width: 1024, height: 768 },
    { layout: "top-bar", width: 1440, height: 900 },
  ] as const;

  /**
   * The boxes of the place held, the closed second bar's and the second stage's, found from the
   * preview's grid and the cell each is placed in, as a box drawn by the page is measured. Summed
   * from the tracks and gaps, not snapped to the pixel fractions layout uses, so to within 1px.
   */
  const heldPlaces = (page: Page) =>
    page.evaluate(() => {
      const preview = document.querySelector(".sandbox-preview");
      if (preview === null) return [];
      const style = getComputedStyle(preview);
      const { top, left } = preview.getBoundingClientRect();
      const tracks = (list: string) => list.split(" ").map(Number.parseFloat);
      const start = (tracksBefore: number[], line: string, gap: string) =>
        tracksBefore
          .slice(0, (Number.parseInt(line, 10) || 1) - 1)
          .reduce((sum, track) => sum + track + Number.parseFloat(gap), 0);
      return (["::before", "::after"] as const).map((part) => {
        const box = getComputedStyle(preview, part);
        const y =
          top +
          Number.parseFloat(style.borderTopWidth) +
          Number.parseFloat(style.paddingTop) +
          start(tracks(style.gridTemplateRows), box.gridRowStart, style.rowGap);
        const x =
          left +
          Number.parseFloat(style.borderLeftWidth) +
          Number.parseFloat(style.paddingLeft) +
          start(tracks(style.gridTemplateColumns), box.gridColumnStart, style.columnGap);
        return [x, y, Number.parseFloat(box.width), Number.parseFloat(box.height)];
      });
    });

  /** The boxes the page draws in that place: the closed second bar and the second stage. */
  const drawnPlaces = (page: Page) =>
    page.evaluate(() =>
      [
        document.querySelector(".sandbox-bar-second"),
        document.querySelectorAll(".sandbox-stage")[1],
      ].map((element) => {
        const { x, y, width, height } = element?.getBoundingClientRect() ?? new DOMRect();
        return [x, y, width, height];
      }),
    );

  for (const design of DESIGNS) {
    test(
      `is the second look's in ${design}, in every UX mode, at 100% and 200% text`,
      TAG,
      async ({ page }) => {
        test.setTimeout(180_000);
        const problems: string[] = [];
        let index = DESIGNS.indexOf(design);
        for (const enlarged of [false, true]) {
          if (enlarged) await setBrowserTextSize(page, 200);
          for (const { layout, width, height } of PLACES) {
            const ux = UX_MODES[index % UX_MODES.length] ?? "comfortable";
            index += 1;
            const where = `${layout} ${String(width)}px ${ux} ${enlarged ? "200%" : "100%"}`;
            const served = await serveInTwo("/sandbox/", EVENTS_PANEL);
            try {
              await page.setViewportSize({ width, height });
              await page.goto(
                `/sandbox/?idg-design=${design}&idg-layout=${layout}&idg-ux=${ux}#v=1&component=idg-button&compare=1&compare.theme=ember`,
                { waitUntil: "commit" },
              );
              await page.waitForFunction(
                () =>
                  document.querySelector('[aria-labelledby="sandbox-slots"]') !== null &&
                  document.querySelector('[aria-labelledby="sandbox-events"]') === null,
              );
              await page.evaluate(
                () =>
                  new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  ),
              );
              // The first stage and the first two panels, which are there before and after.
              const boxes = () =>
                page.evaluate(() =>
                  [
                    document.querySelector(".sandbox-stage"),
                    ...document.querySelectorAll(".sandbox-panels > *"),
                  ]
                    .slice(0, 3)
                    .map((element) => {
                      const {
                        x,
                        y,
                        width: wide,
                      } = element?.getBoundingClientRect() ?? new DOMRect();
                      return [x, y, wide].map(Math.round).join(",");
                    }),
                );
              const expected = await boxes();
              const held = await heldPlaces(page);
              served.release();
              await hydrated(page, "site-sandbox-page");
              await expect(page.locator(".sandbox-stage")).toHaveCount(2);
              const actual = await boxes();
              const drawn = await drawnPlaces(page);
              if (JSON.stringify(actual) !== JSON.stringify(expected)) {
                problems.push(
                  `${where}: ${JSON.stringify(expected)} became ${JSON.stringify(actual)}`,
                );
              }
              const apart = held.some((box, which) =>
                box.some((edge, at) => Math.abs(edge - (drawn[which]?.[at] ?? Infinity)) > 1),
              );
              if (held.length !== 2 || apart) {
                problems.push(
                  `${where}: the place held ${JSON.stringify(held)}, the second look drawn ${JSON.stringify(drawn)}`,
                );
              }
            } finally {
              served.release();
              // Off the page before its server closes, so that nothing it still asks for is refused.
              await page.goto("about:blank");
              await served.close();
            }
          }
        }
        expect(problems).toEqual([]);
      },
    );
  }

  // The parser may stop anywhere in the preview and the browser paint what it has: the place is
  // held from where it stays, so nothing in the preview, nor the place, moves as the rest arrives.
  const SPLITS = [
    { before: '<details class="sandbox-bar"', has: ".sandbox-preview", not: ".sandbox-bar" },
    { before: '<div class="sandbox-stage"', has: ".sandbox-bar", not: ".sandbox-stage" },
    { before: '<iframe class="sandbox-frame"', has: ".sandbox-stage", not: ".sandbox-frame" },
    { before: '<p class="sandbox-stage-note"', has: ".sandbox-frame", not: ".sandbox-stage-note" },
    { before: '<div class="sandbox-panels"', has: ".sandbox-stage-note", not: ".sandbox-panels" },
  ] as const;
  const ARRIVALS = [
    { layout: "split-hero", width: 1024, height: 768 },
    { layout: "split-hero", width: 1440, height: 900 },
    { layout: "top-bar", width: 390, height: 844 },
    { layout: "top-bar", width: 1440, height: 900 },
  ] as const;
  for (const { before, has, not } of SPLITS) {
    for (const { layout, width, height } of ARRIVALS) {
      test(
        `is held where it stays when the document stops before ${before}>, in ${layout} at ${String(width)}x${String(height)}`,
        TAG,
        async ({ page }) => {
          test.setTimeout(60_000);
          const served = await serveInTwo("/sandbox/", before);
          try {
            await recordShifts(page);
            await page.setViewportSize({ width, height });
            await page.goto(
              `/sandbox/?idg-layout=${layout}#v=1&component=idg-button&compare=1&compare.theme=ember`,
              { waitUntil: "commit" },
            );
            await page.waitForFunction(
              ([present, absent]) =>
                document.querySelector(present) !== null && document.querySelector(absent) === null,
              [has, not] as const,
            );
            await page.evaluate(
              () =>
                new Promise((resolve) =>
                  requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
            );
            expect(await page.evaluate(() => document.readyState)).toBe("loading");
            const reserved = await page.evaluate(() => {
              const preview = document.querySelector(".sandbox-preview");
              return (["::before", "::after"] as const).map((part) =>
                preview === null ? false : getComputedStyle(preview, part).content !== "none",
              );
            });
            const held = await heldPlaces(page);
            served.release();
            await hydrated(page, "site-sandbox-page");
            await expect(page.locator(".sandbox-stage")).toHaveCount(2);
            const drawn = await drawnPlaces(page);
            // Held at all only as a whole, and then where the second look is drawn.
            expect(reserved[0]).toBe(reserved[1]);
            if (reserved[0] === true) {
              const apart = held.some((box, which) =>
                box.some((edge, at) => Math.abs(edge - (drawn[which]?.[at] ?? Infinity)) > 1),
              );
              expect(apart, `held ${JSON.stringify(held)}, drawn ${JSON.stringify(drawn)}`).toBe(
                false,
              );
            }
            await page.waitForLoadState("load");
            await page.waitForTimeout(300);
            const moved = await page.evaluate(() => {
              const preview = document.querySelector(".sandbox-preview");
              const recorded = (
                window as unknown as {
                  moved: { element: Element | null; before: number[]; after: number[] }[];
                }
              ).moved;
              // The preview's own shifts, its own box's among them, and any the browser names no
              // element for (a pseudo-element's, as the held place is, or a box replaced since).
              return recorded
                .filter(({ element }) => element === null || preview?.contains(element) === true)
                .map(({ element, before: was, after }) => ({
                  element: `${element?.localName ?? ""}.${element?.className ?? ""}`,
                  before: was,
                  after,
                }));
            });
            expect(moved).toEqual([]);
          } finally {
            served.release();
            await page.goto("about:blank");
            await served.close();
          }
        },
      );
    }
  }
});

test.describe("the token inspector, compared", () => {
  const FIRST_LOOK = "&preview.theme=tidal&preview.scheme=light";
  const SECOND_LOOK = "&compare.theme=ember&compare.design=glass&compare.scheme=dark";
  const INSPECTING = `/sandbox/#v=1&component=idg-button${FIRST_LOOK}&compare=1${SECOND_LOOK}&inspect=1`;
  const inspectorRows = (page: Page) => page.locator(".sandbox-inspect-box .inspect-row");

  /**
   * What each token comes to in a frame's own document, which is drawn in that frame's look: a
   * colour, a shadow or a gradient as the property that takes it resolves it, any other as its root
   * holds it. Read independently of the inspector, which reads the looks in the page.
   */
  const frameTokens = (frame: Frame) =>
    frame.evaluate((tokens) => {
      const probe = document.createElement("div");
      document.body.append(probe);
      const found: Record<string, string> = {};
      for (const { name, property } of tokens) {
        if (property === undefined) {
          found[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
          continue;
        }
        probe.style.setProperty(property, `var(${name})`);
        found[name] = getComputedStyle(probe).getPropertyValue(property).trim();
        probe.style.removeProperty(property);
      }
      probe.remove();
      return found;
    }, ALL_TOKENS);

  const marked = (page: Page) =>
    inspectorRows(page).evaluateAll((list) =>
      list
        .filter((row) => row.querySelector(".inspect-differs") !== null)
        .map((row) => row.querySelector("dt")?.textContent ?? ""),
    );

  test(
    "marks in words, read with the value, the tokens whose values differ between the two looks, and only those",
    TAG,
    async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      const [first, second] = await openCompared(page, INSPECTING);
      await expect(inspectorRows(page).first()).toBeVisible();
      const [one, two] = [await frameTokens(first), await frameTokens(second)];
      expect(Object.keys(one)).toHaveLength(ALL_TOKENS.length);
      const differing = ALL_TOKENS.map(({ name }) => name)
        .filter((name) => one[name] !== two[name])
        .sort();
      expect(differing.length).toBeGreaterThan(10);
      expect(differing.length).toBeLessThan(ALL_TOKENS.length);
      await expect.poll(async () => (await marked(page)).sort()).toEqual(differing);
      const row = inspectorRows(page)
        .filter({ has: page.locator(".inspect-differs") })
        .first();
      await expect(row.locator(".inspect-differs")).toHaveText(", differs between the two looks");
      await expect(row.locator(".inspect-differs")).toBeVisible();
      await expect(page.locator(".inspect-only")).toHaveText(
        `Only the tokens that differ between the two looks (${String(differing.length)})`,
      );
    },
  );

  test(
    "shows only the tokens that differ when asked, and either look's values",
    TAG,
    async ({ page, browser, baseURL }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await openCompared(page, INSPECTING);
      await expect(inspectorRows(page).first()).toBeVisible();
      const differing = (await marked(page)).sort();
      await page.getByLabel(/^Only the tokens that differ/).check();
      await expect(inspectorRows(page)).toHaveCount(differing.length);
      expect(await marked(page)).toHaveLength(differing.length);
      expect((await inspectorRows(page).locator("dt").allTextContents()).sort()).toEqual(differing);
      await expect(
        page.getByText(`${String(differing.length)} of ${String(ALL_TOKENS.length)} tokens shown`),
      ).toBeVisible();
      await page.getByLabel(/^Only the tokens that differ/).uncheck();
      await expect(inspectorRows(page)).toHaveCount(ALL_TOKENS.length);
      // Each look's values are what the inspector shows with the preview in that look alone.
      const alone = async (look: string) => {
        const other = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
        const single = await other.newPage();
        const singleProblems = await watchPage(single, baseURL ?? "http://invalid");
        await single.goto(`/sandbox/#v=1&component=idg-button${look}&inspect=1`);
        await hydrated(single, "site-sandbox-page");
        await expect(inspectorRows(single).first()).toBeVisible();
        const values = await shownValues(single);
        await other.close();
        expect(singleProblems).toEqual([]);
        return values;
      };
      const firstAlone = await alone(FIRST_LOOK);
      const secondAlone = await alone(SECOND_LOOK.replaceAll("compare.", "preview."));
      expect(await shownValues(page)).toEqual(firstAlone);
      await expect(page.locator(".inspect-look")).toHaveText(
        "Values in the first look: theme Tidal, design Flat, layout Top bar, UX mode Comfortable, scheme light.",
      );
      await page.getByLabel("the second look").check();
      await expect(page.locator(".inspect-look")).toHaveText(
        "Values in the second look: theme Ember, design Glass, layout Top bar, UX mode Comfortable, scheme dark.",
      );
      await expect.poll(() => shownValues(page)).toEqual(secondAlone);
      expect(secondAlone).not.toEqual(firstAlone);
      await page.getByLabel("the first look").check();
      await expect.poll(() => shownValues(page)).toEqual(firstAlone);
    },
  );

  test("says the one look again once the view is turned off", TAG, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCompared(page, INSPECTING);
    await expect(inspectorRows(page).first()).toBeVisible();
    await revealBar(page);
    await toggle(page).click();
    await expect(page.locator(".inspect-compare")).toHaveCount(0);
    await expect(page.locator(".inspect-differs")).toHaveCount(0);
    await expect(page.locator(".inspect-look")).toHaveText(
      "Values in the preview's look: theme Tidal, design Flat, layout Top bar, UX mode Comfortable, scheme light.",
    );
    await expect(inspectorRows(page)).toHaveCount(ALL_TOKENS.length);
  });
});

const FIT_WIDTHS = [320, 390, 768, 1024, 1440, 1920] as const;

// The compare view on, both bars open and the inspector open with its compare controls, in each
// design of the site, at every width from a phone's to a wide desktop's and, within one load of the
// page at each, every layout and UX mode: nothing cut, spilled or over another control, no word
// broken at 100% text and no sideways scroll then; at 200% (the browser's own text size), nothing
// cut, spilled or over another.
for (const design of DESIGNS) {
  for (const enlarged of [false, true]) {
    test(
      `the compare view in ${design} fits from 320 to 1920px in every layout and UX mode, with the text at ${enlarged ? "200%" : "100%"}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(420_000);
        const problems: string[] = [];
        let met = 0;
        for (const width of FIT_WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await openCompared(
            page,
            `/sandbox/?idg-design=${design}#v=1&component=idg-input&compare=1&compare.theme=ember&compare.ux=compact&inspect=1`,
          );
          if (enlarged) await setBrowserTextSize(page, 200);
          await openBar(page, ".sandbox-bar");
          await openBar(page, ".sandbox-bar-second");
          await expect(page.locator(".inspect-compare")).toBeVisible();
          for (const layout of LAYOUTS) {
            for (const ux of UX_MODES) {
              await page.evaluate(
                ([chosenLayout, chosenUx]) => {
                  const root = document.documentElement;
                  root.setAttribute("data-layout", chosenLayout ?? "");
                  root.setAttribute("data-ux", chosenUx ?? "");
                },
                [layout, ux],
              );
              await settled(page);
              met += 1;
              const where = `${String(width)}px ${layout}/${ux}`;
              if (!enlarged) {
                const sideways = await sidewaysScroll(page);
                if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
              }
              for (const scope of [".sandbox-preview", ".inspect-compare"]) {
                const { brokenWords, cut, spilled, overlapping } = await misfitsOf(page, scope);
                if (!enlarged) {
                  for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
                }
                for (const what of cut) problems.push(`${where}: ${what} cut`);
                for (const what of spilled) problems.push(`${where}: ${what} spilled`);
                for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
              }
            }
          }
        }
        expect(met).toBe(FIT_WIDTHS.length * LAYOUTS.length * UX_MODES.length);
        expect(problems).toEqual([]);
      },
    );
  }
}

// The compare view, both bars open and the inspector open with its compare controls, in each layout
// of the site and in both schemes, has nothing axe finds wrong.
for (const layout of LAYOUTS) {
  for (const scheme of ["light", "dark"] as const) {
    test(
      `the compare view has no accessibility violations in ${layout}, ${scheme}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width: 1280, height: 900 });
        await openCompared(
          page,
          `/sandbox/?idg-layout=${layout}&idg-scheme=${scheme}#v=1&component=idg-card&prop.heading=Title&slot=Text&compare=1&compare.theme=ember&compare.scheme=dark&inspect=1`,
        );
        await openBar(page, ".sandbox-bar");
        await openBar(page, ".sandbox-bar-second");
        await expect(page.locator(".inspect-differs").first()).toBeVisible();
        await page.locator(".inspect-differs").first().scrollIntoViewIfNeeded();
        await expectNoAxeViolations(page);
      },
    );
  }
}
