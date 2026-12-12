import type { Frame, Locator, Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { misfitsOf, settled as laidOut } from "./misfits";
import { LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import { SANDBOX_LOOK_TAG } from "./parts";
import { encodeState } from "../src/sandbox/state";
import {
  LONG_TEXT,
  capHeight,
  givenHeights,
  measured,
  openSandbox,
  recordStageHeights,
  revealBar,
  settled,
  shownHeight,
} from "./sandbox-page";

// The variation bar and the width of the preview: each choice sets what the frame is drawn in and
// not what the page is, the width is the frame's own, the stage scrolls sideways inside itself and
// the page never does, and both are kept in the address, which is read as untrusted text.

/** Opens the sandbox with its bar open, which every test of its controls needs: it is closed until opened. */
async function openWithBar(page: Page, address?: string): Promise<Frame> {
  const frame = await openSandbox(page, address);
  await revealBar(page);
  return frame;
}

const TAG = { tag: SANDBOX_LOOK_TAG };
const AXES = ["theme", "design", "layout", "ux", "scheme"] as const;
type Axis = (typeof AXES)[number];
const LABELS: Readonly<Record<Axis, string>> = {
  theme: "Preview theme",
  design: "Preview design",
  layout: "Preview layout",
  ux: "Preview UX mode",
  scheme: "Preview scheme",
};
const PRESETS = [320, 390, 768, 1024, 1280] as const;
const FOLLOW = "Follow the page";

/** The values the registry has for an axis, or the scheme, as the bar must offer them. */
function registered(axis: Axis): string[] {
  return axis === "scheme"
    ? ["system", "light", "dark"]
    : REGISTRY[axis].variations.map((variation) => variation.id);
}

const choice = (page: Page, axis: Axis) =>
  page.getByRole("combobox", { name: LABELS[axis], exact: true });
const widthChoice = (page: Page) =>
  page.getByRole("combobox", { name: "Preview width", exact: true });
const widthField = (page: Page) =>
  page.getByRole("textbox", { name: "Preview width in CSS pixels", exact: true });
/**
 * Types a width into the field key by key, as a visitor does, and commits it as one does: Enter, or
 * leaving the field. An empty text clears the field.
 */
async function typeWidth(page: Page, text: string, commit: "Enter" | "Tab" | "none" = "Enter") {
  const field = widthField(page);
  await field.click();
  await field.press("ControlOrMeta+a");
  if (text === "") await field.press("Backspace");
  else await field.pressSequentially(text);
  if (commit !== "none") await field.press(commit);
}
const followButton = (page: Page) =>
  page.getByRole("button", { name: "Follow the page in every choice of the preview", exact: true });
const hash = (page: Page) => new URL(page.url()).hash;

/** The attributes of a document's root that hold the variation, by axis; null where there is none. */
function rootVariation(target: Page | Frame): Promise<Record<Axis, string | null>> {
  return target.evaluate(
    (axes) =>
      Object.fromEntries(
        axes.map((axis) => [axis, document.documentElement.getAttribute(`data-${axis}`)]),
      ) as Record<(typeof axes)[number], string | null>,
    [...AXES],
  );
}

/**
 * What a document is drawn in: the attribute of each axis, or the registry's default where it has
 * none (the page has none until a visitor chooses; the frame is always given each axis).
 */
async function drawnIn(target: Page | Frame): Promise<Record<Axis, string>> {
  const attributes = await rootVariation(target);
  return Object.fromEntries(
    AXES.map((axis) => [axis, attributes[axis] ?? REGISTRY[axis].defaultId]),
  ) as Record<Axis, string>;
}

/** The width the frame element has on the page, and the width of the window inside it. */
async function widths(page: Page, frame: Frame) {
  const element = await page.locator(".sandbox-frame").boundingBox();
  const inside = await frame.evaluate(() => window.innerWidth);
  return { element: Math.round(element?.width ?? 0), inside };
}

/** The widths of a frame that fits the stage: as wide as the window inside it, once laid out. */
async function fitted(page: Page, frame: Frame) {
  await expect
    .poll(async () => {
      const now = await widths(page, frame);
      return now.element === now.inside && now.element > 0;
    })
    .toBe(true);
  return widths(page, frame);
}

/** The stage's own measures: its width, what it holds, and how far it is scrolled. */
function stageMeasures(page: Page) {
  return page.evaluate(() => {
    const stage = document.querySelector(".sandbox-stage");
    return {
      client: stage?.clientWidth ?? 0,
      scroll: stage?.scrollWidth ?? 0,
      left: stage?.scrollLeft ?? 0,
    };
  });
}

/** The alerts showing in the bar. */
const alerts = (page: Page) =>
  page.locator(".sandbox-bar [role='alert']").filter({ hasText: /\S/ });

/** The live region's words: the page's one, in the Content panel. */
const said = (page: Page): Locator => page.locator('p.visually-hidden[role="status"]').first();

test.describe("the variation bar", () => {
  test(
    "offers every value the registry has for each axis and the scheme, after Follow the page",
    TAG,
    async ({ page }) => {
      await openWithBar(page);
      for (const axis of AXES) {
        const options = await choice(page, axis).evaluate((select) =>
          Array.from((select as HTMLSelectElement).options, (option) => [
            option.value,
            option.textContent.trim(),
          ]),
        );
        const labels =
          axis === "scheme"
            ? ["System", "Light", "Dark"]
            : REGISTRY[axis].variations.map((variation) => variation.label);
        expect(options).toEqual([
          ["unset", FOLLOW],
          ...registered(axis).map((value, index) => [value, labels[index]]),
        ]);
        expect(options.length - 1).toBe(axis === "scheme" ? 3 : 8);
      }
    },
  );

  test(
    "sets each axis and the scheme in the frame's root and not in the page's",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      const frame = await openWithBar(page);
      const pageBefore = await rootVariation(page);
      const frameBefore = await drawnIn(frame);
      expect(frameBefore).toEqual(await drawnIn(page));
      for (const axis of AXES) {
        for (const value of registered(axis)) {
          await choice(page, axis).selectOption(value);
          await expect
            .poll(async () => (await drawnIn(frame))[axis], { message: `${axis}=${value}` })
            .toBe(value);
          expect(await rootVariation(page)).toEqual(pageBefore);
          // The other axes stay as the page has them.
          for (const other of AXES.filter((candidate) => candidate !== axis)) {
            expect((await drawnIn(frame))[other], `${other} with ${axis}=${value}`).toBe(
              frameBefore[other],
            );
          }
        }
        await choice(page, axis).selectOption("unset");
        await expect.poll(() => drawnIn(frame)).toEqual(frameBefore);
      }
    },
  );

  test(
    "sets the system scheme in the frame as none, where the page is dark, and the page keeps its own",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page, "/sandbox/?idg-scheme=dark");
      expect((await rootVariation(frame)).scheme).toBe("dark");
      await choice(page, "scheme").selectOption("system");
      await expect.poll(async () => (await rootVariation(frame)).scheme).toBeNull();
      expect((await rootVariation(page)).scheme).toBe("dark");
      await choice(page, "scheme").selectOption("light");
      await expect.poll(async () => (await rootVariation(frame)).scheme).toBe("light");
      expect((await rootVariation(page)).scheme).toBe("dark");
    },
  );

  test(
    "follows the page in an axis left unset, through a change made with the Appearance control, and not in one the preview sets",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      await choice(page, "theme").selectOption("ember");
      await expect.poll(async () => (await rootVariation(frame)).theme).toBe("ember");
      // The site's own control changes the page's design, and its theme as well.
      await page.getByRole("button", { name: "Appearance", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Appearance" });
      await expect(dialog).toBeVisible();
      const switcher = page.locator("idg-dialog idg-variation-switcher");
      await switcher.locator('idg-field[data-control="design"] select').selectOption("glass");
      await switcher
        .locator('idg-field[data-control="theme"]')
        .locator('idg-radio[value="tidal"] input')
        .check();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      expect((await rootVariation(page)).design).toBe("glass");
      expect((await rootVariation(page)).theme).toBe("tidal");
      await expect.poll(async () => (await rootVariation(frame)).design).toBe("glass");
      // The theme the preview sets is not the page's.
      expect((await rootVariation(frame)).theme).toBe("ember");
      await followButton(page).click();
      await expect.poll(async () => (await rootVariation(frame)).theme).toBe("tidal");
      expect((await rootVariation(frame)).design).toBe("glass");
      // And what is chosen after is shown, with the page's other axes still followed.
      await choice(page, "layout").selectOption("bento");
      await expect.poll(async () => (await rootVariation(frame)).layout).toBe("bento");
      expect((await rootVariation(page)).layout).not.toBe("bento");
    },
  );

  test(
    "returns every axis to the page's with Follow the page, and writes none of them in the address",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      const before = await drawnIn(frame);
      await expect(followButton(page)).toBeDisabled();
      for (const [axis, value] of [
        ["theme", "ember"],
        ["design", "glass"],
        ["layout", "bento"],
        ["ux", "focus"],
        ["scheme", "dark"],
      ] as const) {
        await choice(page, axis).selectOption(value);
      }
      await expect.poll(async () => (await rootVariation(frame)).ux).toBe("focus");
      await expect(followButton(page)).toBeEnabled();
      expect(hash(page)).toContain("preview.theme=ember");
      await followButton(page).click();
      await expect.poll(() => drawnIn(frame)).toEqual(before);
      for (const axis of AXES) await expect(choice(page, axis)).toHaveValue("unset");
      expect(hash(page)).not.toContain("preview.");
      await expect(followButton(page)).toBeDisabled();
    },
  );

  test("says each change in the page's live region", TAG, async ({ page }) => {
    await openWithBar(page);
    await choice(page, "theme").selectOption("ember");
    await expect(said(page)).toHaveText("Preview theme: Ember.");
    await choice(page, "ux").selectOption("focus");
    await expect(said(page)).toHaveText(`Preview UX mode: ${uxLabel("focus")}.`);
    await choice(page, "theme").selectOption("unset");
    await expect(said(page)).toHaveText("Preview theme: follows the page.");
    await widthChoice(page).selectOption("768");
    await expect(said(page)).toHaveText("Preview width: 768 pixels.");
    await widthChoice(page).selectOption("unset");
    await expect(said(page)).toHaveText("Preview width: fit to the stage.");
    await choice(page, "scheme").selectOption("dark");
    await followButton(page).click();
    await expect(said(page)).toHaveText("The preview follows the page in every choice.");
  });

  test("is used by the keyboard alone", TAG, async ({ page }) => {
    const frame = await openWithBar(page);
    await choice(page, "design").focus();
    await page.keyboard.press("ArrowDown");
    const first = REGISTRY.design.variations[0]?.id;
    await expect.poll(async () => (await rootVariation(frame)).design).toBe(first);
    await widthField(page).focus();
    await page.keyboard.type("640");
    await page.keyboard.press("Enter");
    await expect.poll(() => widths(page, frame)).toEqual({ element: 640, inside: 640 });
    await followButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(choice(page, "design")).toHaveValue("unset");
    expect(hash(page)).toBe("#v=1&component=idg-button&slot=Save&preview.width=640");
  });
});

function uxLabel(id: string): string {
  return REGISTRY.ux.variations.find((variation) => variation.id === id)?.label ?? id;
}

test.describe("the preview's width", () => {
  test(
    "is each preset's and the field's, in the frame element and in the window inside it, and fit fills the stage",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      const frame = await openWithBar(page);
      const fit = await fitted(page, frame);
      const stage = await stageMeasures(page);
      expect(fit.element).toBe(stage.client);
      for (const preset of PRESETS) {
        await widthChoice(page).selectOption(String(preset));
        await expect.poll(() => widths(page, frame)).toEqual({ element: preset, inside: preset });
        await expect(widthChoice(page)).toHaveValue(String(preset));
        await expect(widthField(page)).toHaveValue(String(preset));
        expect(hash(page)).toContain(`&preview.width=${String(preset)}`);
      }
      for (const typed of [240, 500, 1999, 2560]) {
        await typeWidth(page, String(typed));
        await expect.poll(() => widths(page, frame)).toEqual({ element: typed, inside: typed });
        await expect(widthChoice(page)).toHaveValue(
          PRESETS.includes(typed as never) ? String(typed) : "custom",
        );
      }
      await widthChoice(page).selectOption("unset");
      await expect.poll(() => widths(page, frame)).toEqual(fit);
      await expect(widthField(page)).toHaveValue("");
      expect(hash(page)).not.toContain("preview.");
      await typeWidth(page, "390");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 390, inside: 390 });
      await typeWidth(page, "");
      await expect.poll(() => widths(page, frame)).toEqual(fit);
      await expect(widthChoice(page)).toHaveValue("unset");
      expect(hash(page)).not.toContain("preview.");
    },
  );

  test(
    "applies nothing, refuses nothing and says nothing while a width is typed, whatever its prefixes are",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      await typeWidth(page, "500");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 500, inside: 500 });
      const address = hash(page);
      const heard = await said(page).innerText();
      expect(heard).toBe("Preview width: 500 pixels.");
      const field = widthField(page);
      for (const text of ["2561", "3000", "99999", "12", "7"]) {
        await field.click();
        await field.press("ControlOrMeta+a");
        for (const key of text) {
          await field.press(key);
          // Every prefix is a text of its own that nothing has taken yet, valid or not.
          expect(hash(page), `${text} at ${key}`).toBe(address);
          await expect(alerts(page), `${text} at ${key}`).toHaveCount(0);
          await expect(field).not.toHaveAttribute("aria-invalid", "true");
          expect(await widths(page, frame)).toEqual({ element: 500, inside: 500 });
        }
        await expect(said(page)).toHaveText(heard);
      }
      await field.blur();
    },
  );

  for (const text of ["2561", "3000", "99999"]) {
    test(
      `refuses ${text} whole when it is committed, and the preview and address keep the width they had`,
      TAG,
      async ({ page }) => {
        const frame = await openWithBar(page);
        await typeWidth(page, "500");
        await expect.poll(() => widths(page, frame)).toEqual({ element: 500, inside: 500 });
        const address = hash(page);
        await typeWidth(page, text);
        const field = page.locator("idg-field", { has: widthField(page) });
        await expect(field).toContainText("Not used: a whole number of pixels from 240 to 2560.");
        await expect(widthField(page)).toHaveAttribute("aria-invalid", "true");
        await expect(widthField(page)).toHaveValue(text);
        expect(await widths(page, frame)).toEqual({ element: 500, inside: 500 });
        expect(hash(page)).toBe(address);
        await expect(said(page)).toHaveText("Preview width: 500 pixels.");
      },
    );
  }

  test(
    "keeps the width it has for a text that is no width, committed by Enter or by leaving the field, and says why beside it",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      await typeWidth(page, "500");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 500, inside: 500 });
      const address = hash(page);
      const field = page.locator("idg-field", { has: widthField(page) });
      const refusals = ["239", "12e1", "-300", "3.5", "abc", "0500", "1".repeat(9), "5 0"];
      for (const [index, text] of refusals.entries()) {
        await typeWidth(page, text, index % 2 === 0 ? "Enter" : "Tab");
        await expect(field, text).toContainText(
          "Not used: a whole number of pixels from 240 to 2560.",
        );
        await expect(widthField(page)).toHaveValue(text);
        expect(await widths(page, frame), text).toEqual({ element: 500, inside: 500 });
        expect(hash(page), text).toBe(address);
      }
      // A width committed after takes it back, and the reason goes.
      await typeWidth(page, "501");
      await expect(field).not.toContainText("Not used");
      await expect(widthField(page)).not.toHaveAttribute("aria-invalid", "true");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 501, inside: 501 });
      await typeWidth(page, "2561");
      await expect(field).toContainText("Not used");
      await widthChoice(page).selectOption("320");
      await expect(field).not.toContainText("Not used");
      await expect(widthField(page)).toHaveValue("320");
    },
  );

  test(
    "applies a width typed when it is committed by Enter or by leaving the field, and says so once; empty fits the stage",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      const fit = await fitted(page, frame);
      const live = said(page);
      // What the live region is made to say, one entry for each time its text is set.
      await live.evaluate((region) => {
        const log: string[] = [];
        new MutationObserver(() => log.push(region.textContent)).observe(region, {
          childList: true,
          characterData: true,
          subtree: true,
        });
        (window as unknown as { __said: string[] }).__said = log;
      });
      await typeWidth(page, "640", "none");
      expect(hash(page)).not.toContain("preview.width");
      await widthField(page).press("Enter");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 640, inside: 640 });
      await expect(live).toHaveText("Preview width: 640 pixels.");
      expect(hash(page)).toContain("&preview.width=640");
      await typeWidth(page, "700", "none");
      expect(hash(page)).toContain("&preview.width=640");
      await widthField(page).press("Tab");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 700, inside: 700 });
      await expect(live).toHaveText("Preview width: 700 pixels.");
      await typeWidth(page, "");
      await expect.poll(() => widths(page, frame)).toEqual(fit);
      await expect(live).toHaveText("Preview width: fit to the stage.");
      const log = await page.evaluate(() =>
        (window as unknown as { __said: string[] }).__said.filter((text) => text !== ""),
      );
      expect(log).toEqual([
        "Preview width: 640 pixels.",
        "Preview width: 700 pixels.",
        "Preview width: fit to the stage.",
      ]);
    },
  );

  test(
    "is the window a media query and a container query inside the preview answers to",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      const frame = await openWithBar(
        page,
        "/sandbox/#v=1&component=idg-card&prop.heading=Title&slot=Text",
      );
      const narrow = () => frame.evaluate(() => matchMedia("(max-width: 28rem)").matches);
      const padding = () =>
        frame.evaluate(() => {
          const header = document.querySelector("idg-card")?.shadowRoot?.querySelector(".header");
          return header === null || header === undefined
            ? ""
            : getComputedStyle(header).paddingInlineStart;
        });
      // Each width is waited for in the window inside the frame before anything is read from it:
      // at Fit, which is wider, the query does not match either, and the padding is another's.
      const atWidth = async (width: number) => {
        await widthChoice(page).selectOption(String(width));
        await expect.poll(() => widths(page, frame)).toEqual({ element: width, inside: width });
      };
      await atWidth(1024);
      await expect.poll(narrow).toBe(false);
      const roomy = await padding();
      await atWidth(320);
      await expect.poll(narrow).toBe(true);
      await expect.poll(padding).not.toBe(roomy);
      await atWidth(1024);
      await expect.poll(narrow).toBe(false);
      await expect.poll(padding).toBe(roomy);
      // A container query: the layout's bar is inline from 72rem of its own width, a menu below.
      const layout = await openWithBar(
        page,
        "/sandbox/#v=1&component=idg-layout&preview.width=390",
      );
      const navigation = () =>
        layout.evaluate(() => {
          const shell = document.querySelector("idg-layout")?.shadowRoot?.querySelector(".shell");
          return shell === null || shell === undefined
            ? ""
            : getComputedStyle(shell).getPropertyValue("--_nav").trim();
        });
      await expect.poll(navigation).toBe("disclosure");
      await widthChoice(page).selectOption("1280");
      await expect.poll(navigation).toBe("inline");
      await widthChoice(page).selectOption("390");
      await expect.poll(navigation).toBe("disclosure");
    },
  );
});

test.describe("the frame's height at a width", () => {
  test(
    "is measured from the most when the width changes, and is the same however the width was reached",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await recordStageHeights(page);
      const frame = await openWithBar(
        page,
        `/sandbox/#v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
      );
      await measured(page);
      const wide = await settled(page, frame);
      const cap = await capHeight(page);
      const before = (await givenHeights(page)).length;
      await widthChoice(page).selectOption("320");
      await measured(page);
      const narrow = await settled(page, frame);
      // The text wraps to more lines in a narrower frame, and the frame is taller for it.
      expect(narrow).toBeGreaterThan(wide);
      // The change was measured at the most: the page gave the frame the cap, then the height it needs.
      const given = (await givenHeights(page)).slice(before);
      expect(given).toContain(cap);
      expect(given.at(-1)).toBe(narrow);
      expect(await shownHeight(page)).toBe(narrow);
      // Another way to the same width: the same height, the preview given the most on the way.
      await widthChoice(page).selectOption("1280");
      await measured(page);
      await settled(page, frame);
      await widthChoice(page).selectOption("320");
      await measured(page);
      expect(await settled(page, frame)).toBe(narrow);
      const direct = await openWithBar(
        page,
        `/sandbox/#v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}&preview.width=320`,
      );
      await measured(page);
      expect(await settled(page, direct)).toBe(narrow);
    },
  );

  test(
    "is the most, in one step, for a preview that takes the frame's height, at any width",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await recordStageHeights(page);
      const frame = await openWithBar(
        page,
        "/sandbox/#v=1&component=idg-cover&prop.minHeight=screen",
      );
      await measured(page);
      const cap = await capHeight(page);
      expect(await settled(page, frame)).toBe(cap);
      for (const width of ["320", "1280", "390", "unset"]) {
        await widthChoice(page).selectOption(width);
        await measured(page);
        expect(await settled(page, frame), `at ${width}`).toBe(cap);
      }
    },
  );
});

test.describe("the stage a wide preview scrolls in", () => {
  for (const size of ["100%", "200%"]) {
    test(
      `scrolls sideways inside itself and the page does not, at 320px with the text at ${size}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width: 320, height: 900 });
        await openWithBar(page, "/sandbox/#v=1&component=idg-button&preview.width=1280");
        await page.evaluate((fontSize) => {
          document.documentElement.style.fontSize = fontSize;
        }, size);
        const stage = page.locator(".sandbox-stage");
        await expect(stage).toHaveClass(/has-width/);
        await expect(stage).toHaveAttribute("aria-label", "Preview stage");
        await expect(stage).toHaveAttribute("tabindex", "0");
        expect(
          await page
            .locator(".sandbox-frame")
            .evaluate((frame) => frame.getBoundingClientRect().width),
        ).toBe(1280);
        const before = await stageMeasures(page);
        expect(before.scroll).toBeGreaterThanOrEqual(1280);
        expect(before.client).toBeLessThanOrEqual(320);
        expect(before.left).toBe(0);
        if (size === "100%") expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
        // The stage is reached by the keyboard, and scrolls there.
        await stage.focus();
        await page.keyboard.press("ArrowRight");
        await expect.poll(async () => (await stageMeasures(page)).left).toBeGreaterThan(0);
        await page.keyboard.press("ArrowLeft");
        await expect.poll(async () => (await stageMeasures(page)).left).toBe(0);
        // Focused, it shows a ring drawn inside its own box, so that no side of it is clipped.
        const ring = await stage.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            style: style.outlineStyle,
            width: parseFloat(style.outlineWidth),
            offset: parseFloat(style.outlineOffset),
          };
        });
        expect(ring.style).not.toBe("none");
        expect(ring.width).toBeGreaterThan(0);
        expect(ring.offset).toBeLessThanOrEqual(-ring.width);
        // And as far as the frame goes: its end is reached, as a wheel or a drag would.
        await stage.evaluate((element) => {
          element.scrollLeft = element.scrollWidth;
        });
        const scrolled = await page.evaluate(() => {
          const frame = document.querySelector(".sandbox-frame")?.getBoundingClientRect();
          const box = document.querySelector(".sandbox-stage")?.getBoundingClientRect();
          return {
            windowLeft: window.scrollX,
            frameRight: frame?.right ?? 0,
            stageRight: box?.right ?? 0,
            stageLeft: box?.left ?? 0,
          };
        });
        // The page has not moved sideways, and the frame's end is at the stage's.
        expect(scrolled.windowLeft).toBe(0);
        expect(Math.abs(scrolled.frameRight - scrolled.stageRight)).toBeLessThanOrEqual(2);
        expect(scrolled.stageLeft).toBeGreaterThanOrEqual(0);
        expect(scrolled.stageRight).toBeLessThanOrEqual(320);
        if (size === "100%") expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
      },
    );
  }

  test(
    "has no sideways scroll where the width is the stage's or narrower, and fit has none",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const frame = await openWithBar(page);
      const stage = page.locator(".sandbox-stage");
      await expect(stage).not.toHaveClass(/has-width/);
      await expect(stage).not.toHaveAttribute("tabindex", /.*/);
      await fitted(page, frame);
      const fit = await stageMeasures(page);
      expect(fit.scroll).toBe(fit.client);
      await widthChoice(page).selectOption("320");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 320, inside: 320 });
      const narrow = await stageMeasures(page);
      expect(narrow.scroll).toBe(narrow.client);
      await widthChoice(page).selectOption("unset");
      await expect(stage).not.toHaveAttribute("role", /.*/);
    },
  );
});

test.describe("the look in the address", () => {
  const EVERYTHING =
    "#v=1&component=idg-button&slot=Save&preview.theme=tidal&preview.design=glass&preview.layout=bento&preview.ux=focus&preview.scheme=dark&preview.width=768";

  test(
    "is written as it is set, only where it is not the default, and opens as it was shared",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      expect(hash(page)).toBe("");
      await choice(page, "theme").selectOption("tidal");
      await choice(page, "design").selectOption("glass");
      await choice(page, "layout").selectOption("bento");
      await choice(page, "ux").selectOption("focus");
      await choice(page, "scheme").selectOption("dark");
      await widthChoice(page).selectOption("768");
      await expect.poll(() => hash(page)).toBe(EVERYTHING);
      // Unset, an axis leaves the address, and the others stay.
      await choice(page, "ux").selectOption("unset");
      await expect.poll(() => hash(page)).toBe(EVERYTHING.replace("&preview.ux=focus", ""));
      await choice(page, "ux").selectOption("focus");
      await expect.poll(() => hash(page)).toBe(EVERYTHING);
      // Opened afresh, as a shared link is: each control, the frame and its width are as written.
      const opened = await openWithBar(page, `/sandbox/${EVERYTHING}`);
      for (const [axis, value] of [
        ["theme", "tidal"],
        ["design", "glass"],
        ["layout", "bento"],
        ["ux", "focus"],
        ["scheme", "dark"],
      ] as const) {
        await expect(choice(page, axis)).toHaveValue(value);
        await expect.poll(async () => (await rootVariation(opened))[axis]).toBe(value);
      }
      await expect(widthChoice(page)).toHaveValue("768");
      await expect(widthField(page)).toHaveValue("768");
      await expect.poll(() => widths(page, opened)).toEqual({ element: 768, inside: 768 });
      expect(hash(page)).toBe(EVERYTHING);
      expect(frame).toBeDefined();
    },
  );

  test(
    "is opened by a change of the address, as that address gives it, and is forgotten where it gives none",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page, `/sandbox/${EVERYTHING}`);
      await page.evaluate(() => {
        window.location.hash =
          "v=1&component=idg-button&preview.layout=immersive&preview.width=500";
      });
      await expect(choice(page, "layout")).toHaveValue("immersive");
      await expect(choice(page, "theme")).toHaveValue("unset");
      await expect(widthField(page)).toHaveValue("500");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 500, inside: 500 });
      await page.evaluate(() => {
        window.location.hash = "v=1&component=idg-button";
      });
      await expect(choice(page, "layout")).toHaveValue("unset");
      await expect(widthField(page)).toHaveValue("");
      await expect(widthChoice(page)).toHaveValue("unset");
      await expect.poll(async () => (await rootVariation(frame)).layout).not.toBe("immersive");
    },
  );

  const HOSTILE: readonly (readonly [string, string, number])[] = [
    ["a value the registry has not", "preview.theme=nope", 1],
    ["a value of another axis", "preview.theme=glass", 1],
    ["a value in another case", "preview.design=Glass", 1],
    ["an empty value", "preview.layout=", 1],
    ["a scheme that is not one", "preview.scheme=sepia", 1],
    ["a width below the range", "preview.width=239", 1],
    ["a width above the range", "preview.width=2561", 1],
    ["a width with a zero before it", "preview.width=0320", 1],
    ["a width in parts", "preview.width=320.5", 1],
    ["a width in an exponent", "preview.width=3e2", 1],
    ["a width with a sign", "preview.width=%2B320", 1],
    ["a width as a word", "preview.width=fit", 1],
    ["a width of enormous length", `preview.width=${"9".repeat(3_000)}`, 1],
    ["a name it has not", "preview.palette=ember", 1],
    ["markup as a value", "preview.theme=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E", 1],
    ["a name from Object.prototype", "preview.constructor=ember&preview.__proto__=ember", 2],
    ["an axis given twice", "preview.theme=ember&preview.theme=tidal", 2],
    ["a width given twice", "preview.width=320&preview.width=390", 2],
    ["half of a character", "preview.theme=%ED%A0%80", 1],
  ];

  for (const [what, setting, count] of HOSTILE) {
    test(
      `refuses ${what}, counts it in the note and draws the preview as the page`,
      TAG,
      async ({ page }) => {
        const frame = await openWithBar(page, `/sandbox/#v=1&component=idg-button&${setting}`);
        const note = page.locator(".sandbox-address-note");
        await expect(note).toHaveText(
          `${String(count)} setting${count === 1 ? "" : "s"} in the address could not be used and ${count === 1 ? "was" : "were"} left out.`,
        );
        for (const axis of AXES) await expect(choice(page, axis)).toHaveValue("unset");
        await expect(widthChoice(page)).toHaveValue("unset");
        await expect(widthField(page)).toHaveValue("");
        expect(await drawnIn(frame)).toEqual(await drawnIn(page));
        await fitted(page, frame);
        await expect(page.locator(".sandbox-stage")).not.toHaveClass(/has-width/);
        // Left out, it is not written back, and the rest of the page works.
        await choice(page, "design").selectOption("glass");
        await expect.poll(() => hash(page)).toBe("#v=1&component=idg-button&preview.design=glass");
      },
    );
  }

  test(
    "uses what is valid beside what is not, from a change of the address too",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      await page.evaluate(() => {
        window.location.hash =
          "v=1&component=idg-button&preview.theme=nope&preview.design=glass&preview.width=99&preview.scheme=dark";
      });
      await expect(choice(page, "design")).toHaveValue("glass");
      await expect(choice(page, "scheme")).toHaveValue("dark");
      await expect(choice(page, "theme")).toHaveValue("unset");
      await expect(widthField(page)).toHaveValue("");
      await expect(page.locator(".sandbox-address-note")).toHaveText(
        "2 settings in the address could not be used and were left out.",
      );
      await expect.poll(async () => (await rootVariation(frame)).design).toBe("glass");
    },
  );
});

test.describe("an edit of the look", () => {
  test(
    "from a control drawn before an address was opened edits nothing, and the address opened is shown",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      const marked = [
        ["theme", choice(page, "theme")],
        ["width", widthChoice(page)],
        ["field", widthField(page)],
      ] as const;
      for (const [name, control] of marked) {
        await control.evaluate((native, mark) => {
          ((native.getRootNode() as ShadowRoot).host as HTMLElement).dataset.drawnBefore = mark;
        }, name);
      }
      // Each control drawn before fires in the same task as the opening, before the page draws it.
      await page.evaluate(() => {
        const fire = (mark: string, type: string, detail: unknown) => {
          const control = document.querySelector(`[data-drawn-before="${mark}"]`);
          // A control not found would send nothing, and the test would hold of anything.
          if (control === null) throw new Error(`No control is marked ${mark}`);
          control.dispatchEvent(new CustomEvent(type, { detail }));
        };
        history.replaceState(null, "", "#v=1&component=idg-button&preview.layout=bento");
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        fire("theme", "idgChange", { value: "ember" });
        fire("width", "idgChange", { value: "320" });
        fire("field", "idgChange", { value: "500" });
        fire("field", "idgChange", { value: "abc" });
      });
      await expect(choice(page, "layout")).toHaveValue("bento");
      await expect.poll(async () => (await rootVariation(frame)).layout).toBe("bento");
      expect(hash(page)).toBe("#v=1&component=idg-button&preview.layout=bento");
      await expect(choice(page, "theme")).toHaveValue("unset");
      await expect(widthChoice(page)).toHaveValue("unset");
      await expect(widthField(page)).toHaveValue("");
      await fitted(page, frame);
      await expect(page.locator(".sandbox-stage")).not.toHaveClass(/has-width/);
    },
  );

  test(
    "from Follow the page drawn before an address was opened edits nothing either",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(
        page,
        "/sandbox/#v=1&component=idg-button&preview.theme=ember",
      );
      // The mark goes on idg-button itself, which the page listens to, not on the native button
      // inside its shadow root, which a query of the document does not find.
      await followButton(page).evaluate((button) => {
        ((button.getRootNode() as ShadowRoot).host as HTMLElement).dataset.drawnBefore = "follow";
      });
      await page.evaluate(() => {
        history.replaceState(null, "", "#v=1&component=idg-button&preview.theme=tidal");
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        const control = document.querySelector('[data-drawn-before="follow"]');
        if (control === null) throw new Error("No control is marked follow");
        control.dispatchEvent(new Event("click"));
      });
      await expect(choice(page, "theme")).toHaveValue("tidal");
      await expect.poll(async () => (await rootVariation(frame)).theme).toBe("tidal");
      expect(hash(page)).toBe("#v=1&component=idg-button&preview.theme=tidal");
    },
  );

  test(
    "takes a width with spaces about it as the width, and a text of spaces alone as none",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      await typeWidth(page, "  640  ");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 640, inside: 640 });
      await expect(alerts(page)).toHaveCount(0);
      expect(hash(page)).toContain("preview.width=640");
      await typeWidth(page, "   ");
      await expect(widthChoice(page)).toHaveValue("unset");
      expect(hash(page)).not.toContain("preview.width");
      await expect(alerts(page)).toHaveCount(0);
    },
  );

  test(
    "says each refusal of the width, a second and a third alike, though the words beside the field are the same",
    TAG,
    async ({ page }) => {
      await openWithBar(page);
      const words = "Not used: a whole number of pixels from 240 to 2560.";
      await typeWidth(page, "abc");
      await expect(alerts(page)).toContainText(words);
      // A first refusal is said by the alert, once: the status holds nothing of it.
      await expect(said(page)).not.toContainText(words);
      await typeWidth(page, "abd");
      await expect(said(page)).toContainText(words);
      const mark = () =>
        page.evaluate(() => {
          const span = document.querySelector('p.visually-hidden[role="status"] > span');
          if (span !== null) Object.assign(span, { heard: true });
        });
      await mark();
      await typeWidth(page, "abe");
      // The status draws a new element for each thing it says, which a reader announces again.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const span = document.querySelector('p.visually-hidden[role="status"] > span');
            return span !== null && !("heard" in span) && span.textContent;
          }),
        )
        .toContain(words);
    },
  );

  test("leaves no draft of the width field over an address opened", TAG, async ({ page }) => {
    await openWithBar(page);
    await typeWidth(page, "abc");
    const field = page.locator("idg-field", { has: widthField(page) });
    await expect(field).toContainText("Not used");
    await expect(widthField(page)).toHaveValue("abc");
    await page.evaluate(() => {
      history.replaceState(null, "", "#v=1&component=idg-button&preview.layout=bento");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await expect(choice(page, "layout")).toHaveValue("bento");
    await expect(widthField(page)).toHaveValue("");
    await expect(field).not.toContainText("Not used");
    await expect(widthField(page)).not.toHaveAttribute("aria-invalid", "true");
  });

  test(
    "is undone, with the reason beside the control, where it would take the address past its length",
    TAG,
    async ({ page }) => {
      // An address ten characters short of the most one keeps: a width or a theme takes more.
      const holding = (letters: number) =>
        encodeState({
          tag: "idg-button",
          props: {},
          slots: { "": ["€".repeat(875) + "a".repeat(letters)] },
        });
      const letters = 8_000 - 10 - holding(0).length;
      const address = `#${holding(letters)}`;
      expect(address.length - 1).toBe(7_990);
      const frame = await openWithBar(page, `/sandbox/${address}`);
      await widthChoice(page).selectOption("320");
      const field = page.locator("idg-field", { has: widthChoice(page) });
      await expect(field).toContainText(
        "Not made. The address of this state would be longer than the 8000 characters a link keeps",
      );
      await expect(widthChoice(page)).toHaveValue("unset");
      await choice(page, "theme").selectOption("ember");
      await expect(page.locator("idg-field", { has: choice(page, "theme") })).toContainText(
        "Not made.",
      );
      await expect(choice(page, "theme")).toHaveValue("unset");
      expect(hash(page)).toBe(address);
      await fitted(page, frame);
      expect((await rootVariation(frame)).theme).toBe(REGISTRY.theme.defaultId);
    },
  );

  test(
    "is taken back to the default by Start again, with the properties",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      await choice(page, "theme").selectOption("ember");
      await choice(page, "scheme").selectOption("dark");
      await widthChoice(page).selectOption("390");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 390, inside: 390 });
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(choice(page, "theme")).toHaveValue("unset");
      await expect(choice(page, "scheme")).toHaveValue("unset");
      await expect(widthChoice(page)).toHaveValue("unset");
      await expect(widthField(page)).toHaveValue("");
      expect(hash(page)).toBe("#v=1&component=idg-button&slot=Save");
      await expect.poll(async () => (await widths(page, frame)).element).not.toBe(390);
      expect(await drawnIn(frame)).toEqual(await drawnIn(page));
    },
  );

  test(
    "is kept when another component is chosen or tried, as the viewport is the visitor's",
    TAG,
    async ({ page }) => {
      const frame = await openWithBar(page);
      await choice(page, "design").selectOption("glass");
      await typeWidth(page, "500");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 500, inside: 500 });
      await page.getByRole("combobox", { name: "Component", exact: true }).selectOption("idg-card");
      await expect.poll(() => hash(page)).toContain("component=idg-card");
      expect(hash(page)).toContain("preview.design=glass");
      expect(hash(page)).toContain("preview.width=500");
      await expect(choice(page, "design")).toHaveValue("glass");
      await expect(widthField(page)).toHaveValue("500");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 500, inside: 500 });
      await expect.poll(async () => (await rootVariation(frame)).design).toBe("glass");
      await page.getByRole("button", { name: "Try idg-badge", exact: true }).click();
      await expect.poll(() => hash(page)).toContain("component=idg-badge");
      expect(hash(page)).toContain("preview.design=glass");
      expect(hash(page)).toContain("preview.width=500");
      await expect.poll(() => widths(page, frame)).toEqual({ element: 500, inside: 500 });
    },
  );
});

test.describe("what stays where it is when the look changes", () => {
  /**
   * The boxes of what is above the stage, in the page's own coordinates, and the stage's left and
   * width. Of the bar, its place and width, and of what is in it only the places across: its summary says the look in words, which
   * take more or fewer lines as the look changes, and the controls under it go down or up with them.
   */
  const placed = (page: Page) =>
    page.evaluate(() => {
      const boxes = [
        ...document.querySelectorAll("h1, .sandbox-head, .sandbox-bar, .sandbox-bar *"),
      ]
        .filter((element) => element.localName !== "option")
        .map((element) => {
          const box = element.getBoundingClientRect();
          if (element.localName === "details") {
            return [
              element.localName,
              box.left + window.scrollX,
              box.top + window.scrollY,
              box.width,
            ];
          }
          return element.closest(".sandbox-bar") !== null
            ? [element.localName, box.left + window.scrollX, box.width]
            : [
                element.localName,
                box.left + window.scrollX,
                box.top + window.scrollY,
                box.width,
                box.height,
              ];
        });
      const stage = document.querySelector(".sandbox-stage")?.getBoundingClientRect();
      return {
        boxes,
        stage: [stage?.left, stage?.width],
        scrollY: window.scrollY,
        scrollX: window.scrollX,
      };
    });

  test(
    "keeps the bar's places across, the heading and the stage's own width where they are, and the page from scrolling sideways, for every change of the look",
    TAG,
    async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 600, height: 900 });
      await openWithBar(page);
      await hydrated(page, "site-sandbox-page");
      await revealBar(page);
      const start = await placed(page);
      expect(start.boxes.length).toBeGreaterThan(20);
      const changes: [string, () => Promise<unknown>][] = [
        ["a theme", () => choice(page, "theme").selectOption("ember")],
        ["a design", () => choice(page, "design").selectOption("brutalist")],
        ["a layout", () => choice(page, "layout").selectOption("immersive")],
        ["a UX mode", () => choice(page, "ux").selectOption("focus")],
        ["a dark scheme", () => choice(page, "scheme").selectOption("dark")],
        ["a width wider than the stage", () => widthChoice(page).selectOption("1280")],
        ["a width narrower than the stage", () => widthChoice(page).selectOption("320")],
        ["the narrowest width", () => typeWidth(page, "240")],
        ["the widest width", () => typeWidth(page, "2560")],
        ["fit", () => widthChoice(page).selectOption("unset")],
        ["the page's look again", () => followButton(page).click()],
      ];
      for (const [what, change] of changes) {
        const before = hash(page);
        await change();
        // Every change of the list changes the address, so this is the change having been made.
        await expect.poll(() => hash(page), what).not.toBe(before);
        await laidOut(page);
        const now = await placed(page);
        const moved = now.boxes.filter(
          (box, index) => JSON.stringify(box) !== JSON.stringify(start.boxes[index]),
        );
        expect(moved, `what moved with ${what}`).toEqual([]);
        expect(now.boxes.length).toBe(start.boxes.length);
        expect(now.stage, `the stage with ${what}`).toEqual(start.stage);
        expect(now.scrollX).toBe(0);
        expect(await sidewaysScroll(page), `sideways scroll with ${what}`).toBeLessThanOrEqual(0);
      }
    },
  );
});

const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const THEMES = REGISTRY.theme.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);

/** What does not fit in the page as it is laid out now: the bar, the stage and the rest of the page. */
async function fitProblems(page: Page, where: string, enlarged: boolean): Promise<string[]> {
  const problems: string[] = [];
  if (!enlarged) {
    const sideways = await sidewaysScroll(page);
    if (sideways > 0) problems.push(`${where}: scrolls ${String(sideways)}px sideways`);
  }
  const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
    page,
    enlarged ? ".sandbox" : undefined,
  );
  if (!enlarged) for (const word of brokenWords) problems.push(`${where}: "${word}" broken`);
  for (const what of cut) problems.push(`${where}: ${what} cut`);
  for (const what of spilled) problems.push(`${where}: ${what} spilled`);
  for (const pair of overlapping) problems.push(`${where}: ${pair} overlap`);
  return problems;
}

// The bar and a width that scrolls the stage, in every design with a layout and every UX mode, at the
// smallest phone, with the text at twice its size in one UX mode of each pair, and in a wide window.
DESIGNS.forEach((design, designIndex) => {
  const layout = LAYOUTS[designIndex % LAYOUTS.length] ?? "top-bar";
  test(
    `the sandbox in ${design} with ${layout} fits its bar and a scrolling stage in every UX mode, at 320px and 1920px, and with its text at 200% in one`,
    TAG,
    async ({ page }) => {
      test.setTimeout(150_000);
      const problems: string[] = [];
      for (const [uxIndex, ux] of UX_MODES.entries()) {
        const turn = designIndex + uxIndex;
        const theme = THEMES[turn % THEMES.length] ?? "aurora";
        const scheme = turn % 2 === 0 ? "light" : "dark";
        const preset = PRESETS[turn % PRESETS.length] ?? 320;
        for (const [window, width, sizes] of [
          [320, preset, designIndex % UX_MODES.length === uxIndex ? ["100%", "200%"] : ["100%"]],
          [1920, 2560, ["100%"]],
        ] as const) {
          await page.setViewportSize({ width: window, height: 900 });
          await page.goto(
            `/sandbox/?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}&idg-scheme=${scheme}#v=1&component=idg-input&preview.width=${String(width)}&preview.design=${DESIGNS[(designIndex + 3) % DESIGNS.length] ?? design}`,
          );
          await hydrated(page, "site-sandbox-page");
          await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
          // The address differs from the last in its fragment alone, so this is the same document,
          // still scrolled to the summary that was pressed at 320px: under a sticky header, which
          // covers a link there, and no place a fit is measured from.
          await page.evaluate(() => {
            scrollTo(0, 0);
          });
          // The bar is a disclosure: measured closed at each size of text, then opened once and measured
          // at each, so that it is pressed once however the page was left.
          for (const open of [false, true]) {
            if (open) await revealBar(page);
            for (const size of sizes) {
              await page.evaluate((fontSize) => {
                document.documentElement.style.fontSize = fontSize;
              }, size);
              await laidOut(page);
              const where = `${theme}/${ux}/${scheme} at ${String(window)}px with text at ${size}, width ${String(width)}`;
              problems.push(
                ...(await fitProblems(page, open ? `${where}, bar open` : where, size !== "100%")),
              );
            }
          }
        }
      }
      expect(problems).toEqual([]);
    },
  );
});

// Every design in every layout and every UX mode, at the smallest phone, at 100% and at 200% text.
DESIGNS.forEach((design, designIndex) => {
  test(
    `the sandbox in ${design} fits its bar in every layout and every UX mode, at 320px, with its text at 100% and at 200%`,
    TAG,
    async ({ page }) => {
      test.setTimeout(480_000);
      const problems: string[] = [];
      await page.setViewportSize({ width: 320, height: 900 });
      for (const [layoutIndex, layout] of LAYOUTS.entries()) {
        for (const [uxIndex, ux] of UX_MODES.entries()) {
          const turn = designIndex + layoutIndex + uxIndex;
          const theme = THEMES[turn % THEMES.length] ?? "aurora";
          const preset = PRESETS[turn % PRESETS.length] ?? 320;
          await page.goto(
            `/sandbox/?idg-design=${design}&idg-theme=${theme}&idg-layout=${layout}&idg-ux=${ux}#v=1&component=idg-input&preview.width=${String(preset)}`,
          );
          await hydrated(page, "site-sandbox-page");
          await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
          // The bar is a disclosure: measured closed at each size of text, then opened once and measured
          // at each, so that it is pressed once however the page was left.
          for (const open of [false, true]) {
            if (open) await revealBar(page);
            for (const size of ["100%", "200%"]) {
              await page.evaluate((fontSize) => {
                document.documentElement.style.fontSize = fontSize;
              }, size);
              await laidOut(page);
              const where = `${layout}/${ux}/${theme} with text at ${size}, width ${String(preset)}`;
              problems.push(
                ...(await fitProblems(page, open ? `${where}, bar open` : where, size !== "100%")),
              );
            }
          }
        }
      }
      expect(problems).toEqual([]);
    },
  );
});

test.describe("the variation bar's accessibility", () => {
  LAYOUTS.forEach((layout, index) => {
    const scheme = index % 2 === 0 ? "light" : "dark";
    test(
      `passes axe in ${layout}, ${scheme}, with a preview wider than its stage and a variation of its own`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width: 900, height: 900 });
        await openWithBar(
          page,
          `/sandbox/?idg-layout=${layout}&idg-scheme=${scheme}#v=1&component=idg-card&prop.heading=Title&slot=Text&preview.width=1280&preview.theme=tidal&preview.scheme=${scheme === "dark" ? "light" : "dark"}`,
        );
        await laidOut(page);
        await expectNoAxeViolations(page);
        // And open, with a refusal and a draft showing beside the field.
        await revealBar(page);
        await typeWidth(page, "12");
        await expect(page.locator(".sandbox-bar")).toContainText("Not used");
        await expectNoAxeViolations(page);
      },
    );
  });
});
