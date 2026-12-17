import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";
import { hydrated } from "./pages";

export const DEMO_PATH = "/sandbox/brand/";

/** Opens the demo as a visitor first finds it: the editor is not drawn, and the button that asks for it is. */
export async function openDemoFirstState(page: Page, query = ""): Promise<void> {
  await page.goto(`${DEMO_PATH}${query}`);
  await hydrated(page, "site-brand-demo-page");
  await expect(editBrandButton(page)).toBeVisible();
}

/** Opens the demo and asks for its editor, then waits until the editor is drawn and its own script has taken the page over. */
export async function openDemo(page: Page, query = ""): Promise<void> {
  await openDemoFirstState(page, query);
  await editBrandButton(page).click();
  await expect(editor(page).getByRole("button", { name: "Save brand kit" })).toBeVisible({
    timeout: 10_000,
  });
}

/** The button of the editor's place that draws the editor, which is there until it has been pressed. */
export function editBrandButton(page: Page): Locator {
  return page.getByRole("button", { name: "Edit this brand", exact: true });
}

/** The heading of the editor's place, which is drawn before the editor is and which focus goes to when the editor arrives. */
export function editorHeading(page: Page): Locator {
  return page.getByRole("heading", { name: "Brand kit editor", exact: true });
}

/** The demo's editor: the page draws one, and the guidelines it previews with are inside it. */
export function editor(page: Page): Locator {
  return page.locator("idg-brand-editor");
}

/** The preview region, which wears the saved kit's theme. */
export function region(page: Page): Locator {
  return page.locator(".brand-region");
}

/** The colours of the saved kit, as the page's own swatches draw them, and not the editor's preview of them. */
export function savedSwatches(page: Page): Locator {
  return coloursDisclosure(page).locator("idg-brand-swatches");
}

/** The disclosure that holds the saved kit's colours, closed until it is asked for. */
export function coloursDisclosure(page: Page): Locator {
  return page.locator("details.brand-colours");
}

/** The disclosure that holds the saved kit's export, closed until it is asked for. */
export function exportDisclosure(page: Page): Locator {
  return page.locator("details.brand-export");
}

/** The saved kit's export, which the page draws only while its disclosure is open: this opens it and waits for it. */
export async function openExport(page: Page): Promise<Locator> {
  if ((await exportDisclosure(page).getAttribute("open")) === null) {
    await exportDisclosure(page).locator("summary").click();
  }
  const drawn = exportDisclosure(page).locator("idg-brand-export");
  await expect(drawn.getByRole("button", { name: /^Download.*(stylesheet|CSS)/i })).toBeVisible();
  return drawn;
}

/** The text field of the editor with this name, which is one of its colours. */
export function editorField(page: Page, name: string): Locator {
  return editor(page).getByRole("textbox", { name, exact: true });
}

/** Types a colour into the editor and saves the kit, and waits until the editor says it is saved. */
export async function saveWithPrimary(page: Page, colour: string): Promise<void> {
  await editorField(page, "Primary colour").fill(colour);
  await saveKit(page);
}

export async function saveKit(page: Page): Promise<void> {
  await editor(page).getByRole("button", { name: "Save brand kit" }).click();
  await expect(
    editor(page).locator("idg-alert").filter({ hasText: "Brand kit saved." }),
  ).toBeVisible();
}

/**
 * The custom properties the region has been given through its style object, by name. They are the
 * only thing the page writes to the region: the page's own stylesheet holds the rest.
 */
export function regionProperties(page: Page): Promise<Record<string, string>> {
  return region(page).evaluate((element) => {
    const found: Record<string, string> = {};
    for (const name of element.style) found[name] = element.style.getPropertyValue(name);
    return found;
  });
}

/** The look attributes (`data-theme`, `-design`, `-layout`, `-ux`, `-scheme`) of the region and of the page's root. */
export function looks(page: Page): Promise<{ region: string[][]; root: string[][] }> {
  return page.evaluate(() => {
    const read = (element: Element | null) =>
      [...(element?.attributes ?? [])]
        .filter((attribute) => /^data-(theme|design|layout|ux|scheme)$/.test(attribute.name))
        .map((attribute) => [attribute.name, attribute.value] as string[])
        .sort();
    return {
      region: read(document.querySelector(".brand-region")),
      root: read(document.documentElement),
    };
  });
}

/** Chooses an option of one of the preview's four controls, by the control's label and the option's value. */
export async function choose(page: Page, control: string, value: string): Promise<void> {
  await page.getByRole("combobox", { name: control, exact: true }).selectOption(value);
}

/** The text of a status or an alert in the editor's logo group, folded. */
export function logoGroup(page: Page, name: "Logo" | "Mark"): Locator {
  return editor(page).getByRole("group", { name: new RegExp(`^${name}( optional)?$`) });
}

/** Starts a new kit and waits until the editor is the empty one the press brought, which replaces the one that was there. */
export async function startNewKit(page: Page): Promise<void> {
  await page.getByRole("button", { name: "New kit", exact: true }).click();
  await expect(editorField(page, "Name")).toHaveValue("");
}

/**
 * Waits until no transition or animation is running anywhere in the page, in the shadow trees of its
 * components too and on their `::before` and `::after`: what a test reads or checks after a change
 * is then the colour the components end on and not one on the way. A change made by the page's
 * script can start a transition outside the region too, as a button the script draws does, which
 * starts in another look than its own and moves to it. Frames are awaited first so that a transition
 * the change started has begun, and again after each wait, so that one started meanwhile is waited
 * for as well. An animation that never ends (a spinner) is not waited for, nor one held still
 * (`playbackRate` 0), which would never end either. Past ten seconds it fails, naming what still
 * runs, rather than wait for the test's own timeout.
 */
export async function arrived(page: Page): Promise<void> {
  const still = await page.evaluate(async () => {
    const running = (): Animation[] => {
      const found = new Set<Animation>();
      const visit = (root: Document | ShadowRoot): void => {
        // A root's animations are its elements' and their pseudo-elements'.
        for (const animation of root.getAnimations()) found.add(animation);
        for (const element of root.querySelectorAll("*")) {
          for (const animation of element.getAnimations({ subtree: true })) found.add(animation);
          if (element.shadowRoot !== null) visit(element.shadowRoot);
        }
      };
      visit(document);
      return [...found].filter(
        (animation) =>
          (animation.playState === "running" || animation.pending) &&
          animation.playbackRate !== 0 &&
          animation.effect?.getComputedTiming().endTime !== Infinity,
      );
    };
    const deadline = performance.now() + 10_000;
    for (;;) {
      for (let frame = 0; frame < 3; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const now = running();
      if (now.length === 0) return [];
      const left = deadline - performance.now();
      if (left <= 0) {
        return now.map((animation) => {
          const target = (animation.effect as KeyframeEffect | null)?.target;
          const name =
            animation instanceof CSSAnimation
              ? animation.animationName
              : animation instanceof CSSTransition
                ? animation.transitionProperty
                : animation.id;
          return `${name} on ${target?.localName ?? "nothing"}${(animation.effect as KeyframeEffect | null)?.pseudoElement ?? ""}`;
        });
      }
      await Promise.race([
        Promise.allSettled(now.map((animation) => animation.finished)),
        new Promise((resolve) => setTimeout(resolve, left)),
      ]);
    }
  });
  if (still.length > 0) {
    throw new Error(`Still running after ten seconds: ${still.join(", ")}`);
  }
}

/** Chooses a file for the editor's logo, through the button that opens the browser's file chooser. */
export async function uploadLogo(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await editor(page).getByRole("button", { name: "Logo optional" }).click();
  await (await chooser).setFiles(path);
}

/**
 * Whether every logo `where` holds is drawn, and how many there are: a picture is drawn once it has
 * loaded and been decoded to a width. A picture the browser refuses is not drawn, and the component
 * then shows the name in its place, so a refused logo leaves no picture to count.
 */
export function drawnLogos(where: Locator): Promise<{ count: number; drawn: boolean }> {
  return where.locator("idg-brand-logo img").evaluateAll((images) => ({
    count: images.length,
    drawn: images.every(
      (image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
    ),
  }));
}
