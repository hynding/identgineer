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
  sizeReports,
} from "./sandbox-page";
import { setBrowserTextSize } from "./identity-demo-page";
import { hydrated } from "./pages";
import { watchPage } from "./watch-page";
import { withClientBuild, withoutClientBuild } from "./without-client-build";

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

/**
 * Waits until the page has stopped reacting: no measure under way, and the frame reporting nothing
 * for a second. Not `settled`, which also holds the stage to the frame's height, and at 200% text
 * the stage's note is taller than a short frame.
 */
async function quiet(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const reports = await sizeReports(page);
        await page.waitForTimeout(1_000);
        return (
          (await sizeReports(page)) === reports &&
          (await page.locator(".sandbox-stage.is-measuring").count()) === 0
        );
      },
      { intervals: [0], timeout: 10_000 },
    )
    .toBe(true);
}

/** What the closed bar may add above the stage at 100% text: its one row and the gap after it. */
const CLOSED_BAR_MOST = 64;

const WINDOWS = [
  { width: 1440, height: 900 },
  { width: 1536, height: 864 },
  { width: 1366, height: 768 },
  { width: 1280, height: 800 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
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
        // Where the stage begins on load is not asserted: the previewed component is under the fold
        // at these sizes with the bar and without it (issue 114 is the page's top).
      },
    );
  }

  test(
    "is drawn at the same height before and after the page hydrates, and moves nothing",
    TAG,
    async ({ page, browser, baseURL }) => {
      const viewport = { width: 1920, height: 1080 };
      const html = await (await page.request.get("/sandbox/")).text();
      expect(html).toContain(": following the page, Fit</span>");
      const heights = () =>
        [".sandbox-bar", ".sandbox-bar > summary"].map(
          (selector) => document.querySelector(selector)?.getBoundingClientRect().height ?? 0,
        );
      // The page as it is served, with no script fetched, and as it is once hydrated.
      const plain = await browser.newContext({ viewport, baseURL });
      const served = await plain.newPage();
      const servedProblems = await watchPage(served, baseURL ?? "http://invalid");
      await served.route(/\.js(\?|$)/, (route) => route.abort());
      await served.goto("/sandbox/");
      await served.waitForTimeout(500);
      const before = await served.evaluate(heights);
      await plain.close();
      // The two scripts it loads, the head script and the client build's entry, are refused.
      expect(servedProblems).toEqual(
        Array.from({ length: 2 }, () => "console error: Failed to load resource: net::ERR_FAILED"),
      );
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
  const LONG_LOOK =
    "&preview.theme=graphite&preview.design=brutalist&preview.layout=split-hero&preview.ux=comfortable&preview.scheme=light";
  const POSITION_CASES = [
    { size: WINDOWS[0], look: "", text: "100%" },
    { size: WINDOWS[4], look: "", text: "100%" },
    { size: WINDOWS[6], look: "", text: "100%" },
    { size: WINDOWS[5], look: LONG_LOOK, text: "100%" },
    { size: WINDOWS[6], look: LONG_LOOK, text: "100%" },
    { size: WINDOWS[6], look: LONG_LOOK, text: "200%" },
  ] as const;
  for (const { size, look, text } of POSITION_CASES) {
    test(
      `keep their place in the window while the width and the UX mode change, at ${String(size.width)}x${String(size.height)}${look === "" ? "" : " in a long look"} with the text at ${text}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(90_000);
        await recordStageHeights(page);
        await page.setViewportSize(size);
        const frame = await openSandbox(
          page,
          `/sandbox/#v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}${look}`,
        );
        await page.evaluate((fontSize) => {
          document.documentElement.style.fontSize = fontSize;
        }, text);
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
        const scrolled = await page.evaluate(() => window.scrollY);
        for (const change of [
          () => choice(page, "Preview width").selectOption("320"),
          () => choice(page, "Preview width").selectOption("1280"),
          () => choice(page, "Preview width").selectOption("unset"),
          () => choice(page, "Preview UX mode").selectOption({ index: 2 }),
        ]) {
          await change();
          // A frame is laid out only in view: where the open bar is as tall as the window, the stage
          // is brought into view to settle and the page is put back, as the visitor's scroll was.
          await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
          await quiet(page);
          await page.evaluate((y) => {
            window.scrollTo(0, y);
          }, scrolled);
          expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
        }
      },
    );
  }

  for (const size of [WINDOWS[5], WINDOWS[6]]) {
    test(
      `leave the stage where it is at ${String(size.width)}x${String(size.height)} when every choice of the look and the width is made with the bar open`,
      TAG,
      async ({ page }) => {
        test.setTimeout(90_000);
        await recordStageHeights(page);
        await page.setViewportSize(size);
        await openSandbox(page);
        await revealBar(page);
        const before = await stageTop(page);
        for (const [name, value] of [
          ["Preview theme", "graphite"],
          ["Preview design", "brutalist"],
          ["Preview layout", "split-hero"],
          ["Preview UX mode", "comfortable"],
          ["Preview scheme", "light"],
          ["Preview width", "320"],
          ["Preview width", "1280"],
        ] as const) {
          await choice(page, name).selectOption(value);
          expect(await stageTop(page), `${name} ${value}`).toBe(before);
          // And once the preview has measured and drawn the choice, which can move it later. A
          // frame is laid out only in view, and the stage's top is read from the document's.
          await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
          await quiet(page);
          expect(await stageTop(page), `${name} ${value}, settled`).toBe(before);
        }
      },
    );
  }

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
    "names its summary for what it does while open, and announces nothing by being opened or closed",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openSandbox(page, "/sandbox/#v=1&component=idg-button&preview.theme=ember");
      await expect(summary(page)).toHaveAccessibleName("Preview look: theme Ember");
      await page.evaluate(() => {
        const record: string[] = [];
        Object.assign(window, { announced: record });
        const status = document.querySelector("p.visually-hidden[role=status]");
        if (status === null) throw new Error("no live region");
        new MutationObserver((list) => {
          for (const entry of list) record.push(entry.type);
        }).observe(status, { childList: true, characterData: true, subtree: true });
      });
      const announced = () =>
        page.evaluate(() => (window as unknown as { announced: string[] }).announced.length);
      await summary(page).click();
      await expect(summary(page)).toHaveAccessibleName("Preview look");
      expect(await announced()).toBe(0);
      await choice(page, "Preview width").selectOption("768");
      await expect(summary(page)).toHaveAccessibleName("Preview look");
      await expect(summary(page)).toHaveText("Preview look: theme Ember, 768 pixels wide");
      await expect.poll(announced).toBeGreaterThan(0);
      const afterChange = await announced();
      await summary(page).click();
      await expect(summary(page)).toHaveAccessibleName(
        "Preview look: theme Ember, 768 pixels wide",
      );
      // Opening and closing announce nothing; the one change made was announced by the live region.
      await page.waitForTimeout(300);
      expect(await announced()).toBe(afterChange);
    },
  );

  test("keeps the focus in an open bar when the window is resized", TAG, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openSandbox(page);
    await revealBar(page);
    await choice(page, "Preview width").focus();
    for (const width of [390, 320, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(bar(page)).toHaveAttribute("open", "");
      expect(
        await page.evaluate(() => document.activeElement?.closest(".sandbox-bar") != null),
      ).toBe(true);
    }
  });

  for (const size of [WINDOWS[0], WINDOWS[5]]) {
    test(
      `lays the eight controls in two rows of four at ${String(size.width)}px and in one column at 390px`,
      TAG,
      async ({ page }) => {
        await page.setViewportSize(size);
        await openSandbox(page);
        await revealBar(page);
        // The controls by the column they are in: the follow button is at the foot of its cell, so
        // its top is not its row's, but its left is its column's.
        const columns = async () =>
          page.evaluate(() => {
            const lefts = [...document.querySelectorAll(".sandbox-bar-controls > *")]
              .filter((element) => element.getBoundingClientRect().height > 0)
              .map((element) => Math.round(element.getBoundingClientRect().left));
            return [...new Set(lefts)].map(
              (left) => lefts.filter((other) => other === left).length,
            );
          });
        expect(await columns()).toEqual([2, 2, 2, 2]);
        // Just below 64rem the columns are the width's to fit, no longer four.
        await page.setViewportSize({ width: 1023, height: size.height });
        expect((await columns()).length).toBeLessThan(4);
        await page.setViewportSize({ width: 390, height: size.height });
        expect(await columns()).toEqual([8]);
      },
    );
  }
});

// A shared address that sets a long look is served with the closed bar's words for the default look,
// which become the address's once the page is hydrated: the row can wrap then, and the stage moves
// by what the README states, at most (issue 86, 107-3). The figures are the most measured in either
// font the suite is run with (Inter, and DejaVu where Inter is not installed).
const LONG_LOOK_ADDRESS =
  "/sandbox/#v=1&component=idg-button&preview.theme=graphite&preview.design=brutalist&preview.layout=split-hero&preview.ux=comfortable&preview.scheme=light";
const CLOSED_ROW_MOVES = [
  { width: 390, height: 844, text: 100, most: 50 },
  { width: 600, height: 900, text: 100, most: 26 },
  { width: 768, height: 1024, text: 100, most: 27 },
  { width: 1024, height: 768, text: 100, most: 0 },
  { width: 1440, height: 900, text: 100, most: 0 },
  { width: 390, height: 844, text: 200, most: 205 },
  { width: 1024, height: 768, text: 200, most: 49 },
] as const;

test.describe("the closed bar's row, for a shared address of a long look", () => {
  for (const { width, height, text, most } of CLOSED_ROW_MOVES) {
    test(
      `moves the stage at most ${String(most)}px as the page hydrates at ${String(width)}x${String(height)} with the text at ${String(text)}%`,
      TAG,
      async ({ page }) => {
        await page.setViewportSize({ width, height });
        await withoutClientBuild(page);
        await page.goto(LONG_LOOK_ADDRESS);
        await setBrowserTextSize(page, text);
        await page.evaluate(() => document.fonts.ready);
        const served = await stageTop(page);
        await withClientBuild(page);
        await page.goto("about:blank");
        await page.goto(LONG_LOOK_ADDRESS);
        await setBrowserTextSize(page, text);
        await hydrated(page, "site-sandbox-page");
        await expect(summary(page)).toContainText(/graphite/i);
        await page.evaluate(() => document.fonts.ready);
        const moved = (await stageTop(page)) - served;
        expect(moved).toBeGreaterThanOrEqual(0);
        expect(moved).toBeLessThanOrEqual(most);
      },
    );
  }
});
