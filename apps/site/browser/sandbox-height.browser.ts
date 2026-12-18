import type { Frame, Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { BUNDLES } from "@identgineer/components/bundles";
import { readDocsFile } from "../src/reference/docs-file";
import { sandboxCatalogue } from "../src/sandbox/catalogue-build";
import { SANDBOX_PROTOCOL, SANDBOX_PROTOCOL_VERSION } from "../src/sandbox/protocol";
import { expect, test } from "./fixtures";
import { DENSE_SCREEN, SANDBOX_HEIGHT_TAG } from "./parts";
import {
  LONG_TEXT,
  capHeight,
  contentHeight,
  drawn,
  givenHeights,
  measured,
  openSandbox,
  recordStageHeights,
  reportList,
  scrollsInside,
  repeatedReports,
  settled,
  sizeReports,
  stageHeights,
} from "./sandbox-page";

// The preview frame's height (src/sandbox/frame-height.ts), run twice: with scrollbars hidden, as
// Playwright has them, and shown, as most desktops but a Mac's do, where a scrollbar narrows the
// frame's content while it is taller than the frame (playwright.config.ts). Each test watches the
// heights the visitor sees the frame at, not only the last.

const CATALOGUE = sandboxCatalogue(readDocsFile(), BUNDLES);
const COVER = "v=1&component=idg-cover&prop.minHeight=screen";
/** The prerendered frame's height, the least. */
const FLOOR = 128;

/** Opens the sandbox in a window of a size, the frame in view, where the browser lays it out. */
async function openInView(
  page: Page,
  address: string,
  size = { width: 1280, height: 720 },
): Promise<Frame> {
  await recordStageHeights(page);
  await page.setViewportSize(size);
  const frame = await openSandbox(page, `/sandbox/#${address}`);
  await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
  return frame;
}

/** Opens another address in the same page, as a link would, and brings the frame into view. */
async function goTo(page: Page, frame: Frame, address: string, tag: string): Promise<void> {
  await page.evaluate((hash) => {
    location.hash = hash;
  }, address);
  await expect.poll(() => drawn(frame)).toContain(`<${tag}`);
  await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
}

/** The heights seen since a count of them, as the visitor saw them. */
async function seenSince(page: Page, count: number): Promise<number[]> {
  return (await stageHeights(page)).slice(count);
}

test.describe("the sandbox's frame height", { tag: SANDBOX_HEIGHT_TAG }, () => {
  test("shows a card at its content's height in one step from the least, and says nothing more once settled", async ({
    page,
  }) => {
    const frame = await openInView(
      page,
      `v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
    );
    const height = await settled(page, frame);
    expect(height).toBeGreaterThan(FLOOR);
    expect(await stageHeights(page)).toEqual([FLOOR, height]);
    expect(await scrollsInside(frame)).toBe(false);
  });

  test("marks the stage as measuring exactly while the frame is measured at the most", async ({
    page,
  }) => {
    // Each state of the frame's height and the stage's mark the page renders, in order.
    await page.addInitScript(() => {
      if (window.parent !== window) return;
      const states: string[] = [];
      Object.assign(window, { measureStates: states });
      const record = () => {
        const stage = document.querySelector(".sandbox-stage");
        const height = stage?.querySelector(".sandbox-frame")?.getAttribute("height") ?? "";
        const mark = stage?.classList.contains("is-measuring") === true ? " measuring" : "";
        if (height !== "" && states.at(-1) !== `${height}${mark}`) states.push(`${height}${mark}`);
      };
      new MutationObserver(record).observe(document, {
        attributes: true,
        attributeFilter: ["height", "class"],
        childList: true,
        subtree: true,
      });
    });
    const frame = await openInView(page, "v=1&component=idg-checkbox");
    await measured(page);
    const states = () =>
      page.evaluate(() => (window as unknown as { measureStates: string[] }).measureStates);
    const cap = String(await capHeight(page));
    const once = [String(FLOOR), `${cap} measuring`, String(FLOOR)];
    expect(await states()).toEqual(once);
    // Another variation is a new state, measured too.
    const theme = REGISTRY.theme.variations.find(
      (variation) => variation.id !== REGISTRY.theme.defaultId,
    )?.id;
    await page.evaluate((id) => {
      document.documentElement.setAttribute("data-theme", id ?? "");
    }, theme);
    await expect
      .poll(() => frame.evaluate(() => document.documentElement.dataset.theme))
      .toBe(theme);
    await measured(page);
    expect(await states()).toEqual([...once, ...once.slice(1)]);
    await goTo(page, frame, COVER, "idg-cover");
    await measured(page);
    expect(await states()).toEqual([...once, ...once.slice(1), `${cap} measuring`, cap]);
  });

  test("follows a card's text typed in key by key without measuring it from the most again", async ({
    page,
  }) => {
    const frame = await openInView(page, "v=1&component=idg-card&slot=Short");
    await settled(page, frame);
    const given = (await givenHeights(page)).length;
    const slot = page.getByRole("textbox", { name: "Default slot", exact: true });
    await slot.press("End");
    await page.keyboard.type(` ${LONG_TEXT.slice(0, 160)}`, { delay: 15 });
    await expect.poll(() => drawn(frame)).toContain(LONG_TEXT.slice(140, 160));
    const height = await settled(page, frame);
    const cap = await capHeight(page);
    expect(height).toBeLessThan(cap);
    const typed = (await givenHeights(page)).slice(given);
    expect(typed.at(-1)).toBe(height);
    expect(typed).not.toContain(cap);
  });

  test("never says the same twice, as the window's width changes by a little or its height not at all", async ({
    page,
  }) => {
    const frame = await openInView(page, "v=1&component=idg-badge");
    await settled(page, frame);
    for (const width of [1200, 1195, 1190, 1185, 1180, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      await page.waitForTimeout(200);
    }
    expect(await settled(page, frame)).toBe(FLOOR);
    expect(await sizeReports(page)).toBeGreaterThan(1);
    expect(await repeatedReports(page)).toBe(0);
  });

  test("shows a preview shorter than the least at the least", async ({ page }) => {
    const frame = await openInView(page, "v=1&component=idg-badge");
    expect(await contentHeight(frame)).toBeLessThan(FLOOR);
    expect(await settled(page, frame)).toBe(FLOOR);
    expect(await stageHeights(page)).toEqual([FLOOR]);
  });

  const WRAPPING = {
    "idg-card": `v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
    "idg-sign-in": "component=idg-sign-in",
  };
  for (const [tag, address] of Object.entries(WRAPPING)) {
    test(`follows ${tag} as the window narrows to 360px and widens again, a step each way and one more where a scrollbar goes`, async ({
      page,
    }) => {
      const frame = await openInView(page, address);
      const wide = await settled(page, frame);
      const before = (await stageHeights(page)).length;
      await page.setViewportSize({ width: 360, height: 720 });
      const narrow = await settled(page, frame);
      expect(narrow).not.toBe(wide);
      const narrowing = await seenSince(page, before);
      expect(narrowing.at(-1)).toBe(narrow);
      expect(narrowing.length === 1 || narrowing.length === 2).toBe(true);
      await page.setViewportSize({ width: 1280, height: 720 });
      expect(await settled(page, frame)).toBe(wide);
      expect(await seenSince(page, before + narrowing.length)).toEqual([wide]);
    });
  }

  test("shows a cover as tall as the screen at the most in one step, which scrolls in it, and does not move as its text is typed in", async ({
    page,
  }) => {
    const frame = await openInView(page, COVER);
    const cap = await capHeight(page);
    expect(await settled(page, frame)).toBe(cap);
    expect(await stageHeights(page)).toEqual([FLOOR, cap]);
    expect(await scrollsInside(frame)).toBe(true);
    const slot = page.getByRole("textbox", { name: "Default slot", exact: true });
    await slot.press("End");
    await page.keyboard.type(" More", { delay: 25 });
    await expect.poll(() => drawn(frame)).toContain("More");
    await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
    expect(await settled(page, frame)).toBe(cap);
    expect(await stageHeights(page)).toEqual([FLOOR, cap]);
  });

  test("shows idg-layout, which takes the screen's height too, at the most in one step", async ({
    page,
  }) => {
    const frame = await openInView(page, "v=1&component=idg-layout");
    const cap = await capHeight(page);
    expect(await settled(page, frame)).toBe(cap);
    expect(await stageHeights(page)).toEqual([FLOOR, cap]);
  });

  test("shows a cover chosen after a card at the most in one step from the card's height", async ({
    page,
  }) => {
    const frame = await openInView(
      page,
      `v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
    );
    const card = await settled(page, frame);
    expect(card).toBeGreaterThan(FLOOR);
    await goTo(page, frame, COVER, "idg-cover");
    const cap = await capHeight(page);
    expect(await settled(page, frame)).toBe(cap);
    expect(await stageHeights(page)).toEqual([FLOOR, card, cap]);
  });

  test("shows a cover made as tall as the screen by its property, out of view, at the most in one step once in view", async ({
    page,
  }) => {
    // The same element drawn anew: its property changes, and the frame must report the height of
    // the state it draws, not of the one before it, which it still shows until the element renders.
    const frame = await openInView(page, "v=1&component=idg-cover&prop.minHeight=m", {
      width: 390,
      height: 844,
    });
    const before = await settled(page, frame);
    const cap = await capHeight(page);
    expect(before).toBeLessThan(cap);
    const seen = (await stageHeights(page)).length;
    // The control at the top of the window, as the visitor has it when choosing, the frame above.
    await page.getByRole("combobox", { name: "minHeight", exact: true }).evaluate((select) => {
      select.scrollIntoView({ block: "start" });
    });
    expect(
      await page.evaluate(() => {
        const box = document.querySelector(".sandbox-stage")?.getBoundingClientRect();
        return box !== undefined && (box.bottom <= 0 || box.top >= innerHeight);
      }),
    ).toBe(true);
    await page.getByRole("combobox", { name: "minHeight", exact: true }).selectOption("screen");
    await expect.poll(() => drawn(frame)).toContain('min-height="screen"');
    expect(
      await page.evaluate(() => {
        const box = document.querySelector(".sandbox-stage")?.getBoundingClientRect();
        return box !== undefined && (box.bottom <= 0 || box.top >= innerHeight);
      }),
    ).toBe(true);
    await measured(page);
    expect(await settled(page, frame)).toBe(cap);
    expect(await seenSince(page, seen)).toEqual([cap]);
  });

  // A measure left pending out of view, and the window grown meanwhile: the stage goes to the new
  // most in one step once in view, not through the old most or the height before (issue 86, 96-3).
  test("shows a cover made as tall as the screen out of view, the window grown meanwhile, at the new most in one step once in view", async ({
    page,
  }) => {
    const frame = await openInView(page, "v=1&component=idg-cover&prop.minHeight=m", {
      width: 390,
      height: 700,
    });
    await settled(page, frame);
    const seen = (await stageHeights(page)).length;
    await page.getByRole("combobox", { name: "minHeight", exact: true }).evaluate((select) => {
      select.scrollIntoView({ block: "start" });
    });
    await page.getByRole("combobox", { name: "minHeight", exact: true }).selectOption("screen");
    await expect.poll(() => drawn(frame)).toContain('min-height="screen"');
    expect(
      await page.evaluate(() => {
        const box = document.querySelector(".sandbox-stage")?.getBoundingClientRect();
        return box !== undefined && (box.bottom <= 0 || box.top >= innerHeight);
      }),
    ).toBe(true);
    await expect(page.locator(".sandbox-stage")).toHaveClass(/is-measuring/);
    await page.setViewportSize({ width: 390, height: 844 });
    const cap = await capHeight(page);
    await measured(page);
    expect(await settled(page, frame)).toBe(cap);
    expect(await seenSince(page, seen)).toEqual([cap]);
  });

  for (const zoom of [0.67, 0.33, 0.25]) {
    test(`ends each measure on a page zoomed to ${String(zoom)}, where the frame given the most is laid out a few pixels off it`, async ({
      page,
    }) => {
      const frame = await openInView(page, "v=1&component=idg-cover&prop.minHeight=m", {
        width: 1280,
        height: 900,
      });
      await settled(page, frame);
      await page.evaluate((factor) => {
        document.documentElement.style.zoom = String(factor);
      }, zoom);
      const cap = await capHeight(page);
      for (const step of ["screen", "m", "screen"]) {
        await goTo(page, frame, `v=1&component=idg-cover&prop.minHeight=${step}`, "idg-cover");
        await expect.poll(() => drawn(frame)).toContain(`min-height="${step}"`);
        await measured(page);
        const shown = await page.evaluate(() => {
          const stage = document.querySelector(".sandbox-stage");
          return [
            stage?.clientHeight,
            Number(stage?.querySelector("iframe")?.getAttribute("height")),
          ];
        });
        if (step === "screen") expect(shown).toEqual([cap, cap]);
        else expect(shown[0]).toBe(shown[1]);
      }
    });
  }

  test(`ends each measure ${DENSE_SCREEN}, at each window height from 600 to 640px`, async ({
    page,
  }) => {
    const frame = await openInView(page, "v=1&component=idg-cover&prop.minHeight=m", {
      width: 1280,
      height: 600,
    });
    await settled(page, frame);
    await page.evaluate(() => {
      document.documentElement.style.zoom = "0.25";
    });
    // The screen's two device pixels reach the page and its frame, which the zoom of the page leaves
    // at half a device pixel; in a browser where they reached the page alone, the frame would have
    // a quarter of one, and the test would not be of a dense screen.
    await expect
      .poll(async () => [
        await page.evaluate(() => devicePixelRatio),
        await frame.evaluate(() => devicePixelRatio),
      ])
      .toEqual([2, 0.5]);
    const wrong: string[] = [];
    for (let height = 600; height <= 640; height += 1) {
      await page.setViewportSize({ width: 1280, height });
      for (const step of ["screen", "m"]) {
        await goTo(
          page,
          frame,
          `v=1&component=idg-cover&prop.minHeight=${step}&slot=${String(height)}`,
          "idg-cover",
        );
        await expect.poll(() => drawn(frame)).toContain(`min-height="${step}"`);
        await measured(page);
        const given = Number(await page.locator(".sandbox-frame").getAttribute("height"));
        if (step === "screen" && given !== (await capHeight(page)))
          wrong.push(`${String(height)}px`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("reports a state's height only once the element has rendered it, never the height of the state before, changed in the same element while the frame has the most", async ({
    page,
  }) => {
    // A cover as tall as the frame is its frame's height and its padding; one of a fixed least
    // height in a frame taller than it, the frame's height alone.
    const frame = await openInView(page, "v=1&component=idg-cover&prop.minHeight=m", {
      width: 1280,
      height: 900,
    });
    const before = await settled(page, frame);
    const minHeight = page.getByRole("combobox", { name: "minHeight", exact: true });
    // The second change comes while the first is measured, the frame given the most.
    await minHeight.selectOption("xl");
    await minHeight.selectOption("screen");
    await expect.poll(() => drawn(frame)).toContain('min-height="screen"');
    expect(await settled(page, frame)).toBe(720);
    const reports = await reportList(page);
    const last = Math.max(...reports.map(([, , draw]) => draw));
    const ofLast = reports.filter(([, , draw]) => draw === last);
    expect(before).toBeLessThan(720);
    expect(ofLast.length).toBeGreaterThan(0);
    expect(ofLast.map(([height, viewport]) => height - viewport)).toEqual(ofLast.map(() => 54));
  });

  test("takes no report of a new state made before the frame had its most height, as a frame in a process of its own could send, nor a late one of the state before", async ({
    page,
  }) => {
    // In the frame, before its own script: answer the next render at once with a reading not
    // made at the most, as a frame laid out after the page's message could, and once the frame
    // has settled with a late one of the state before made at the most.
    await page.addInitScript(
      ([protocol, version]) => {
        if (window.parent === window) return;
        const sizing = window as unknown as { staleOnce?: number; staleSent?: boolean };
        window.addEventListener("message", (event) => {
          const data = event.data as { type?: unknown; draw?: unknown };
          // The most height, which the test gives once it wants the next render answered.
          const stale = sizing.staleOnce ?? 0;
          if (data.type !== "render" || stale === 0) return;
          sizing.staleOnce = 0;
          // Heights within the bounds and the badge's neither, so taking either would show.
          window.parent.postMessage(
            {
              protocol,
              version,
              type: "size",
              height: 200,
              viewport: 300,
              draw: data.draw,
            },
            "*",
          );
          setTimeout(() => {
            window.parent.postMessage(
              {
                protocol,
                version,
                type: "size",
                height: 300,
                viewport: stale,
                draw: Number(data.draw) - 1,
              },
              "*",
            );
            sizing.staleSent = true;
          }, 500);
        });
      },
      [SANDBOX_PROTOCOL, SANDBOX_PROTOCOL_VERSION] as const,
    );
    const frame = await openInView(
      page,
      `v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
    );
    const card = await settled(page, frame);
    const before = (await stageHeights(page)).length;
    const given = (await givenHeights(page)).length;
    const cap = await capHeight(page);
    await frame.evaluate((most) => {
      (window as unknown as { staleOnce: number }).staleOnce = most;
    }, cap);
    await goTo(page, frame, "v=1&component=idg-badge", "idg-badge");
    expect(await settled(page, frame)).toBe(FLOOR);
    expect(
      await frame.evaluate(() => (window as unknown as { staleSent?: boolean }).staleSent),
    ).toBe(true);
    expect(card).toBeGreaterThan(FLOOR);
    expect(await seenSince(page, before)).toEqual([FLOOR]);
    expect((await givenHeights(page)).slice(given)).toEqual([cap, FLOOR]);
  });

  for (const size of [
    { width: 360, height: 500 },
    { width: 1280, height: 900 },
  ]) {
    test(`gives a cover's least height the same frame height opened directly or after one as tall as the screen, at ${String(size.width)} by ${String(size.height)}`, async ({
      page,
    }) => {
      const direct: number[] = [];
      const frame = await openInView(page, "v=1&component=idg-cover&prop.minHeight=xs", size);
      for (const step of ["m", "xl", "2xl"]) {
        await goTo(page, frame, `v=1&component=idg-cover&prop.minHeight=${step}`, "idg-cover");
        direct.push(await settled(page, frame));
      }
      const cap = await capHeight(page);
      for (const [index, step] of ["m", "xl", "2xl"].entries()) {
        await goTo(page, frame, COVER, "idg-cover");
        expect(await settled(page, frame)).toBe(cap);
        const before = (await stageHeights(page)).length;
        await goTo(page, frame, `v=1&component=idg-cover&prop.minHeight=${step}`, "idg-cover");
        const height = await settled(page, frame);
        expect(height).toBe(direct[index]);
        // At most one step: none where the least height is taller than the most too.
        expect(await seenSince(page, before)).toEqual(height === cap ? [] : [height]);
      }
      expect(direct[0]).toBeLessThan(direct[2] ?? 0);
    });
  }

  test("takes no report of a new most made at the height the frame had before the window shrank, as a frame laid out late could send", async ({
    page,
  }) => {
    // In the frame, before its own script: answer the next request for the height at once with a
    // reading at the frame's height before, as a frame not yet given the new most could.
    await page.addInitScript(
      ([protocol, version]) => {
        if (window.parent === window) return;
        const sizing = window as unknown as { staleAt?: number; staleSent?: boolean };
        window.addEventListener("message", (event) => {
          const data = event.data as { type?: unknown; draw?: unknown };
          const stale = sizing.staleAt ?? 0;
          if (data.type !== "measure" || stale === 0) return;
          sizing.staleAt = 0;
          // A height within the new bounds that the cover never has, so taking it would show.
          window.parent.postMessage(
            { protocol, version, type: "size", height: 200, viewport: stale, draw: data.draw },
            "*",
          );
          sizing.staleSent = true;
        });
      },
      [SANDBOX_PROTOCOL, SANDBOX_PROTOCOL_VERSION] as const,
    );
    const frame = await openInView(page, COVER, { width: 1280, height: 900 });
    expect(await settled(page, frame)).toBe(720);
    await frame.evaluate(() => {
      (window as unknown as { staleAt: number }).staleAt = 720;
    });
    const before = (await stageHeights(page)).length;
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
    expect(await settled(page, frame)).toBe(480);
    expect(
      await frame.evaluate(() => (window as unknown as { staleSent?: boolean }).staleSent),
    ).toBe(true);
    expect(await seenSince(page, before)).toEqual([480]);
  });

  test("answers a request for the height made while a new element's code still loads only once it has rendered", async ({
    page,
  }) => {
    // The code of the components drawn next is held back a while, so the element is in the frame
    // but not yet rendered when the window's height changes.
    let holding = false;
    await page.context().route(/\.entry\.js$/, async (route) => {
      if (holding) await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });
    const frame = await openInView(page, "v=1&component=idg-badge", { width: 1280, height: 900 });
    await settled(page, frame);
    holding = true;
    const before = (await stageHeights(page)).length;
    await page.evaluate((hash) => {
      location.hash = hash;
    }, COVER);
    await expect.poll(() => drawn(frame)).toContain("<idg-cover");
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
    expect(await settled(page, frame)).toBe(480);
    expect(await seenSince(page, before)).toEqual([480]);
  });

  test("measures a cover again at the window's new most as the window's height changes, in one step each way", async ({
    page,
  }) => {
    const frame = await openInView(page, COVER, { width: 1280, height: 900 });
    expect(await settled(page, frame)).toBe(720);
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
    expect(await settled(page, frame)).toBe(480);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".sandbox-stage").scrollIntoViewIfNeeded();
    expect(await settled(page, frame)).toBe(720);
    expect(await stageHeights(page)).toEqual([FLOOR, 720, 480, 720]);
  });

  test("follows a growing text area to the most as lines are typed fast into it, scrolling in it, and back as they are deleted", async ({
    page,
  }) => {
    const frame = await openInView(page, "v=1&component=idg-textarea&prop.autogrow=true", {
      width: 1280,
      height: 900,
    });
    const first = await settled(page, frame);
    await frame.locator("textarea").click();
    for (let line = 0; line < 40; line += 1) {
      await page.keyboard.press("Enter");
      await page.waitForTimeout(20 + (line % 14));
    }
    expect(await contentHeight(frame)).toBeGreaterThan(720);
    expect(await settled(page, frame)).toBe(720);
    expect(await scrollsInside(frame)).toBe(true);
    for (let line = 0; line < 40; line += 1) await page.keyboard.press("Backspace");
    expect(await settled(page, frame)).toBe(first);
  });

  test("follows a card whose padding grows through a transition, and as it shrinks back", async ({
    page,
  }) => {
    const frame = await openInView(
      page,
      `v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
      { width: 1280, height: 900 },
    );
    const first = await settled(page, frame);
    const pad = (padding: string) =>
      frame.evaluate((value) => {
        const card = document.querySelector<HTMLElement>(".sandbox-frame-root > *");
        if (card === null) return;
        card.style.transition = "padding 700ms linear";
        card.style.padding = value;
      }, padding);
    await pad("400px");
    expect(await settled(page, frame)).toBe(720);
    await pad("");
    expect(await settled(page, frame)).toBe(first);
  });

  test("follows text appended to a card in twenty steps a frame apart", async ({ page }) => {
    const frame = await openInView(page, "v=1&component=idg-card", { width: 1280, height: 900 });
    const first = await settled(page, frame);
    await frame.evaluate(
      () =>
        new Promise<void>((done) => {
          const card = document.querySelector(".sandbox-frame-root > *");
          let step = 0;
          const timer = setInterval(() => {
            card?.append(" Sample text that runs on and on.".repeat(4));
            step += 1;
            if (step === 20) {
              clearInterval(timer);
              done();
            }
          }, 16);
        }),
    );
    const grown = await settled(page, frame);
    expect(grown).toBeGreaterThan(first);
    expect(grown).toBe(Math.min(720, await contentHeight(frame)));
  });

  test("draws a button whose word is wider than the frame whole, its sideways scrollbar below it", async ({
    page,
  }) => {
    const frame = await openInView(page, `v=1&component=idg-button&slot=${"W".repeat(150)}`, {
      width: 360,
      height: 720,
    });
    await settled(page, frame);
    expect(
      await frame.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(true);
    expect(await scrollsInside(frame)).toBe(false);
  });

  // Every component, as its example starts, settled at its height within the bounds with nothing
  // more reported, in a phone's window and a desktop's: a few to a test.
  const TAGS = CATALOGUE.components.map((entry) => entry.tag);
  const GROUP = 8;
  for (const size of [
    { width: 360, height: 640 },
    { width: 1280, height: 900 },
  ]) {
    for (let start = 0; start < TAGS.length; start += GROUP) {
      const tags = TAGS.slice(start, start + GROUP);
      test(`settles ${tags.join(", ")} with nothing more reported, at ${String(size.width)} by ${String(size.height)}`, async ({
        page,
      }) => {
        const frame = await openInView(page, "v=1&component=idg-button", size);
        await settled(page, frame);
        for (const tag of tags) {
          await goTo(page, frame, `v=1&component=${tag}`, tag);
          await settled(page, frame);
        }
      });
    }
  }
});
