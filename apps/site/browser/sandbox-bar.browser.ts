import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { SANDBOX_LOOK_TAG } from "./parts";
import {
  LONG_TEXT,
  measured,
  openSandbox,
  recordStageHeights,
  revealBar,
  settled,
} from "./sandbox-page";

// The variation bar is a disclosure above the preview at every width, closed until opened: closed it
// is one row that says the look in words, so it adds little above the stage and the stage is in
// view on load; opened, it pushes the stage down by its controls, which the visitor asked for.
// Above the stage, a change of the stage's height cannot move the controls in use.

const TAG = { tag: SANDBOX_LOOK_TAG };

const summary = (page: Page) => page.locator(".sandbox-bar > summary");
const bar = (page: Page) => page.locator("details.sandbox-bar");
const selects = (page: Page) => page.locator(".sandbox-bar idg-select");
const choice = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });

/** The stage's top from the document's, in CSS pixels. */
const stageTop = (page: Page) =>
  page.evaluate(() => {
    const stage = document.querySelector(".sandbox-stage");
    return Math.round((stage?.getBoundingClientRect().top ?? 0) + window.scrollY);
  });

/** Takes the bar out of the page or puts it back, which is how the page was before the bar. */
const hideBar = (page: Page, hidden: boolean) =>
  page.evaluate((value) => {
    const element = document.querySelector(".sandbox-bar");
    if (element instanceof HTMLElement) element.hidden = value;
  }, hidden);

/** What the bar adds above the stage, in CSS pixels: the stage's top with it, less without it. */
async function addedAboveStage(page: Page): Promise<number> {
  const withBar = await stageTop(page);
  await hideBar(page, true);
  const without = await stageTop(page);
  await hideBar(page, false);
  return withBar - without;
}

/** How much of the stage is in the window, in CSS pixels. */
const stageInView = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector(".sandbox-stage")?.getBoundingClientRect();
    if (box === undefined) return 0;
    return Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0));
  });

/** What the closed bar may add above the stage at 100% text: its one row and the gap after it. */
const CLOSED_BAR_MOST = 64;

const WINDOWS = [
  { width: 1440, height: 900, shown: true },
  { width: 1536, height: 864, shown: false },
  { width: 1366, height: 768, shown: false },
  { width: 1280, height: 800, shown: false },
  { width: 1280, height: 720, shown: false },
  { width: 1024, height: 768, shown: true },
  { width: 390, height: 844, shown: false },
] as const;

test.describe("the variation bar above the preview, closed", () => {
  for (const size of WINDOWS) {
    test(
      `adds at most ${String(CLOSED_BAR_MOST)}px above the stage at ${String(size.width)}x${String(size.height)}, with its summary in words`,
      TAG,
      async ({ page }) => {
        await page.setViewportSize(size);
        await openSandbox(page);
        await expect(bar(page)).not.toHaveAttribute("open", /.*/);
        await expect(summary(page)).toBeVisible();
        await expect(summary(page)).toHaveText("Preview look: following the page, Fit");
        await expect(selects(page).first()).toBeHidden();
        const added = await addedAboveStage(page);
        expect(added).toBeGreaterThan(0);
        expect(added).toBeLessThanOrEqual(CLOSED_BAR_MOST);
        // At 1440x900 the page showed the stage's top on load (815px without the bar), and the closed
        // bar leaves it shown (872px). At the other sizes the stage began under the window's edge, or
        // within a bar's height of it (1536x864), without or with the bar: 815px on the page as it is.
        if (size.shown) {
          expect(await stageTop(page)).toBeLessThan(size.height);
          expect(await stageInView(page)).toBeGreaterThan(0);
        }
      },
    );
  }

  test(
    "is drawn at the same height before and after the page hydrates, and moves nothing",
    TAG,
    async ({ page, browser, baseURL }) => {
      const viewport = { width: 1920, height: 1080 };
      const html = await (await page.request.get("/sandbox/")).text();
      expect(html).toContain("Preview look: following the page, Fit");
      const heights = () =>
        [".sandbox-bar", ".sandbox-bar > summary"].map(
          (selector) => document.querySelector(selector)?.getBoundingClientRect().height ?? 0,
        );
      // The page as it is served, with no script fetched, and as it is once hydrated.
      const plain = await browser.newContext({ viewport, baseURL });
      const served = await plain.newPage();
      await served.route(/\.js(\?|$)/, (route) => route.abort());
      await served.goto("/sandbox/");
      await served.waitForTimeout(500);
      const before = await served.evaluate(heights);
      await plain.close();
      await page.setViewportSize(viewport);
      await page.addInitScript(() => {
        const moved: string[] = [];
        Object.assign(window, { barShifts: moved });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const sources = (entry as PerformanceEntry & { sources?: { node: Node | null }[] })
              .sources;
            for (const { node } of sources ?? []) {
              const element = node instanceof Element ? node : node?.parentElement;
              if (element?.closest(".sandbox-bar") != null) moved.push(element.localName);
            }
          }
        }).observe({ type: "layout-shift", buffered: true });
      });
      await openSandbox(page);
      await page.waitForTimeout(500);
      expect(await page.evaluate(heights)).toEqual(before);
      expect(
        await page.evaluate(() => (window as unknown as { barShifts: string[] }).barShifts),
      ).toEqual([]);
    },
  );

  test(
    "shows no controls and opens with its summary at a wide window too",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(page);
      const closed = await stageTop(page);
      await summary(page).click();
      await expect(bar(page)).toHaveAttribute("open", "");
      await expect(selects(page)).toHaveCount(6);
      for (const select of await selects(page).all()) await expect(select).toBeVisible();
      await expect(page.getByRole("button", { name: /^Follow the page/ })).toBeVisible();
      expect(await stageTop(page)).toBeGreaterThan(closed);
      await expect(page.getByRole("group", { name: "Preview look" })).toHaveCount(1);
    },
  );
});

test.describe("the variation bar's controls in use", () => {
  test(
    "keep their place in the window while the stage's height changes with the width and the UX mode",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      for (const size of [WINDOWS[0], WINDOWS[4]]) {
        await recordStageHeights(page);
        await page.setViewportSize(size);
        const frame = await openSandbox(
          page,
          `/sandbox/#v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
        );
        await measured(page);
        await settled(page, frame);
        await revealBar(page);
        const width = choice(page, "Preview width");
        // The controls at the head of the window, with the stage below them in view, which a frame needs to be laid out.
        await width.evaluate((element) => {
          element.scrollIntoView({ block: "start" });
        });
        const top = () =>
          width.evaluate((element) => Math.round(element.getBoundingClientRect().top));
        const before = await top();
        for (const change of [
          () => choice(page, "Preview width").selectOption("320"),
          () => choice(page, "Preview width").selectOption("1280"),
          () => choice(page, "Preview width").selectOption("unset"),
          () => choice(page, "Preview UX mode").selectOption({ index: 1 }),
        ]) {
          await change();
          await settled(page, frame);
          expect(Math.abs((await top()) - before), `at ${String(size.width)}`).toBeLessThanOrEqual(
            1,
          );
        }
      }
    },
  );

  test(
    "leave as much of the preview in view while a field below is typed in as the page had it, less the closed bar",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      const typed = async (hidden: boolean) => {
        await openSandbox(page, "/sandbox/#v=1&component=idg-card&slot=Short");
        await hideBar(page, hidden);
        const added = hidden ? 0 : await addedAboveStage(page);
        const field = page.getByRole("textbox", { name: "Default slot", exact: true });
        await field.focus();
        await field.press("End");
        await page.keyboard.type(" and some more", { delay: 10 });
        return { added, inView: await stageInView(page) };
      };
      for (const size of [WINDOWS[4], WINDOWS[5]]) {
        await page.setViewportSize(size);
        const without = await typed(true);
        const withBar = await typed(false);
        expect(without.inView, `${String(size.width)}x${String(size.height)}`).toBeGreaterThan(0);
        expect(withBar.inView).toBeGreaterThanOrEqual(without.inView - withBar.added);
      }
    },
  );
});

test.describe("the variation bar's disclosure", () => {
  test(
    "opens and closes with its summary, keeps that apart from the address, and keeps it open across a change",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page);
      const address = new URL(page.url()).hash;
      await summary(page).click();
      await expect(bar(page)).toHaveAttribute("open", "");
      await expect(selects(page).first()).toBeVisible();
      expect(new URL(page.url()).hash).toBe(address);
      await choice(page, "Preview theme").selectOption("ember");
      await choice(page, "Preview width").selectOption("768");
      await expect(bar(page)).toHaveAttribute("open", "");
      await expect(summary(page)).toHaveText("Preview look: theme Ember, 768 pixels wide");
      await summary(page).click();
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
      expect(new URL(page.url()).hash).toContain("preview.theme=ember");
      expect(new URL(page.url()).hash).not.toContain("open");
    },
  );

  test(
    "says the look of an address in words, and is opened and closed by the keyboard",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(
        page,
        "/sandbox/#v=1&component=idg-button&preview.design=glass&preview.scheme=dark",
      );
      await expect(summary(page)).toHaveText("Preview look: design Glass, scheme Dark");
      await summary(page).focus();
      await page.keyboard.press("Enter");
      await expect(bar(page)).toHaveAttribute("open", "");
      await page.keyboard.press("Space");
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
    },
  );

  test(
    "is reached before the preview, and the properties after it, by the keyboard",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openSandbox(page, "/sandbox/#v=1&component=idg-button&preview.width=600");
      const order = await page.evaluate(() => {
        const stage = document.querySelector(".sandbox-stage");
        const bar = document.querySelector(".sandbox-bar");
        const properties = document.querySelector("#sandbox-properties");
        const follows = (a: Element | null, b: Element | null) =>
          a !== null &&
          b !== null &&
          Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        return {
          stageAfterBar: follows(bar, stage),
          propertiesAfterStage: follows(stage, properties),
        };
      });
      expect(order).toEqual({ stageAfterBar: true, propertiesAfterStage: true });
      await summary(page).focus();
      await page.keyboard.press("Enter");
      await expect(bar(page)).toHaveAttribute("open", "");
      await page.keyboard.press("Tab");
      expect(
        await page.evaluate(() => document.activeElement?.closest(".sandbox-bar") != null),
      ).toBe(true);
    },
  );

  test(
    "is opened by a control that takes focus, and not by its summary taking it",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page);
      await summary(page).focus();
      await expect(bar(page)).not.toHaveAttribute("open", /.*/);
      // A control of a closed bar is out of the focus order; a script or a find in the page that
      // reaches one raises the event, and the bar opens for it.
      await page.evaluate(() => {
        document
          .querySelector(".sandbox-bar select, .sandbox-bar idg-select")
          ?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      });
      await expect(bar(page)).toHaveAttribute("open", "");
    },
  );
});
