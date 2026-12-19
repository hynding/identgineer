import type { Page } from "@playwright/test";
import { DESIGNS, SCHEMES, UX_MODES, applyAxes } from "./axes";
import { expect, test } from "./fixtures";

// idg-button's look on a native element (`button-look.css`, made from the component's own
// stylesheets) against the component itself, a small ghost button, as a button and as a link: every
// computed style of the native element and of its label is the component's inner control's and
// label's, and its box is the component's, at rest, hovered, focused from the keyboard, pressed and
// disabled, in every design, light and dark, in every UX mode, at 320px with the text at 200%, and
// in forced colours, but for the control's position, which the look leaves out with the spinner.
// The host's own display and vertical alignment are the native element's, since the native element
// is the host and the control at once: the control inside is a flex item of the host, which makes
// its display a block-level one.

const PAGE = "/fixtures/button-look.html";
/** The pairs, the component's id and the native element's. */
const BUTTON = ["component", "native"] as const;
const DISABLED = ["component-disabled", "native-disabled"] as const;
const LINK = ["component-link", "native-link"] as const;
const OUTER_PROPERTIES = ["display", "vertical-align"];
/**
 * The component's control is positioned only as the containing block of its busy spinner, which the
 * look leaves out with it: a native element is not made a positioned box painted above what it
 * overlaps. A positioned box's offsets compute to lengths, a static one's to auto.
 */
const LEFT_OUT_PROPERTIES = new Set([
  "position",
  ...["top", "right", "bottom", "left"],
  ...["inset-block-start", "inset-block-end", "inset-inline-start", "inset-inline-end"],
]);

type State = "rest" | "hover" | "focus-visible" | "active";

async function open(page: Page): Promise<void> {
  await page.goto(PAGE);
  await expect(page.locator("idg-button:not(.hydrated)")).toHaveCount(0);
}

/**
 * What a look comes to on one element: its computed styles (the inner control's for the component,
 * with the host's outer ones), its label's, and its sizes, once every transition has ended.
 */
function lookOf(page: Page, id: string): Promise<Record<string, string>> {
  return page.evaluate(
    ([id, outer]) => {
      const roots: (Document | ShadowRoot)[] = [document];
      for (const root of roots) {
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot) roots.push(element.shadowRoot);
        }
      }
      for (const animation of roots.flatMap((root) => root.getAnimations())) animation.finish();
      const host = document.getElementById(id);
      if (host === null) throw new Error(`no #${id}`);
      const control = host.shadowRoot?.querySelector<HTMLElement>(".control") ?? host;
      const label =
        host.shadowRoot?.querySelector(".label") ?? host.querySelector(".idg-button-look-label");
      if (label === null) throw new Error(`no label in #${id}`);
      const record: Record<string, string> = {};
      const styles = getComputedStyle(control);
      for (const property of styles) record[property] = styles.getPropertyValue(property);
      for (const property of outer) {
        record[property] = getComputedStyle(host).getPropertyValue(property);
      }
      const labelStyles = getComputedStyle(label);
      for (const property of labelStyles) {
        record[`label ${property}`] = labelStyles.getPropertyValue(property);
      }
      const box = control.getBoundingClientRect();
      record["laid-out size"] = `${String(host.offsetWidth)}x${String(host.offsetHeight)}`;
      // A pressed control is scaled, which leaves a difference of a hundred-thousandth of a pixel
      // between two alike at different places on the page.
      record["drawn size"] = `${box.width.toFixed(2)}x${box.height.toFixed(2)}`;
      return record;
    },
    [id, OUTER_PROPERTIES] as const,
  );
}

/** Puts an element in a state: the pointer off or over it, pressed on it, or the keyboard's focus. */
async function enter(page: Page, id: string, state: State): Promise<void> {
  // Released off the element, so a press is no click: the link is not followed.
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  if (state === "rest") return;
  if (state === "focus-visible") {
    // Tab from the page's start until the element (or the control inside it) has the focus.
    for (let presses = 0; presses < 8; presses++) {
      await page.keyboard.press("Tab");
      if (await page.evaluate((id) => document.activeElement?.id === id, id)) return;
    }
    throw new Error(`#${id} took no focus from the keyboard`);
  }
  const box = await page.locator(`#${id}`).boundingBox();
  if (box === null) throw new Error(`#${id} is not drawn`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  if (state === "active") await page.mouse.down();
}

/** Where the native element's look differs from the component's, in a state, one line each. */
async function differences(
  page: Page,
  [component, native]: readonly [string, string],
  state: State,
  where: string,
): Promise<string[]> {
  await enter(page, component, state);
  const expected = await lookOf(page, component);
  await enter(page, native, state);
  const actual = await lookOf(page, native);
  await enter(page, native, "rest");
  return Object.keys({ ...expected, ...actual })
    .filter((key) => !LEFT_OUT_PROPERTIES.has(key) && expected[key] !== actual[key])
    .map(
      (key) =>
        `${where}, ${native} ${state}: ${key} is ${String(actual[key])}, not ${String(expected[key])}`,
    );
}

/** Every state of the button and the link, and the disabled button at rest and hovered. */
async function everyState(page: Page, where: string): Promise<string[]> {
  const found: string[] = [];
  for (const pair of [BUTTON, LINK]) {
    for (const state of ["rest", "hover", "focus-visible", "active"] as const) {
      found.push(...(await differences(page, pair, state, where)));
    }
  }
  for (const state of ["rest", "hover"] as const) {
    found.push(...(await differences(page, DISABLED, state, where)));
  }
  return found;
}

test.describe("idg-button's look on a native element", () => {
  for (const design of DESIGNS) {
    test(`is a small ghost idg-button's in ${design}, light and dark, in every UX mode, at 320px with the text at 200% and in forced colours, in every state`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await open(page);
      const found: string[] = [];
      for (const scheme of SCHEMES) {
        for (const ux of UX_MODES) {
          await applyAxes(page, { design, scheme, ux });
          found.push(...(await everyState(page, `${design}/${scheme}/${ux}`)));
        }
      }
      await page.setViewportSize({ width: 320, height: 720 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      for (const [index, ux] of UX_MODES.entries()) {
        await applyAxes(page, { design, ux, scheme: SCHEMES[index % SCHEMES.length] ?? "light" });
        found.push(...(await everyState(page, `${design}/${ux} at 320px with text at 200%`)));
      }
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "";
      });
      await page.emulateMedia({ forcedColors: "active" });
      for (const scheme of SCHEMES) {
        await applyAxes(page, { design, scheme, ux: "comfortable" });
        found.push(...(await everyState(page, `${design}/${scheme} in forced colours`)));
      }
      expect(found).toEqual([]);
    });
  }
});
