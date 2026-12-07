import { test as plain, type Frame, type Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { BUNDLES } from "@identgineer/components/bundles";
import { readDocsFile } from "../src/reference/docs-file";
import { SAMPLE_PICTURES, type Control, type PropValue } from "../src/sandbox/catalogue";
import { sandboxCatalogue } from "../src/sandbox/catalogue-build";
import { encodeState, startState } from "../src/sandbox/state";
import { SANDBOX_PROTOCOL, SANDBOX_PROTOCOL_VERSION } from "../src/sandbox/protocol";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { LAYOUTS, hydrated, sidewaysScroll } from "./pages";
import {
  FRAME_PATH,
  LONG_TEXT,
  drawn,
  frameHeights,
  openSandbox,
  previewFrame,
  recordFrameHeights,
} from "./sandbox-page";

// The sandbox's page and its preview frame: the frame runs in an opaque origin under its own
// policy, the two talk only by messages that each reads as untrusted, and the state lives in the
// address. The fixture fails any test on a console error, a policy violation or a request to another
// origin, in the page or in the frame.

const CATALOGUE = sandboxCatalogue(readDocsFile(), BUNDLES);
const AXES = ["theme", "design", "layout", "ux", "scheme"] as const;

/** What the frame draws once it has stopped changing: two reads, a moment apart, that agree. */
async function settledDrawing(frame: Frame): Promise<string> {
  let last = await drawn(frame);
  await expect
    .poll(async () => {
      const now = await drawn(frame);
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

/** A value each kind of control takes, for a test that sets every property of a component. */
function acceptedValue(control: Control): PropValue {
  switch (control.kind) {
    case "text":
      return control.url === "link" ? "/identity/" : "Sample";
    case "number":
      return 2;
    case "boolean":
      return true;
    case "choice":
      return control.options.at(-1) ?? "";
  }
}

/**
 * A brand's logo exactly as the brand package's sanitiser returns it, the only text
 * `idg-brand-logo` draws.
 */
const SAMPLE_LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" width="120" height="40"><rect width="40" height="40" rx="8" fill="#4f46e5"/><circle cx="20" cy="20" r="9" fill="#ffffff"/><rect x="50" y="14" width="64" height="12" rx="6" fill="#1e1b4b"/></svg>';

/**
 * The images the preview has painted, inside the shadow roots of its elements: the picture's
 * address, or for a data URL its type alone.
 */
function paintedImages(frame: Frame): Promise<string[]> {
  return frame.evaluate(() => {
    const found: string[] = [];
    const visit = (root: Document | ShadowRoot | Element) => {
      for (const element of root.querySelectorAll("*")) {
        if (element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0) {
          const source = element.getAttribute("src") ?? "";
          found.push(source.startsWith("data:") ? (source.split(/[;,]/)[0] ?? "") : source);
        }
        if (element.shadowRoot) visit(element.shadowRoot);
      }
    };
    visit(document);
    return found;
  });
}

/** The variation a document is drawn in: each axis's attribute on its root, or its default. */
async function variationOf(target: Page | Frame) {
  const attributes = await target.evaluate(
    (names) => names.map((name) => document.documentElement.getAttribute(`data-${name}`)),
    [...AXES],
  );
  return AXES.map((axis, index) => attributes[index] ?? REGISTRY[axis].defaultId);
}

/** The native control of a property in the workbench, by the name its field gives it. */
function control(page: Page, role: "combobox" | "textbox" | "checkbox", name: string) {
  return page.locator(".sandbox-controls").getByRole(role, { name, exact: true });
}

/** The index of an option among a choice property's options, which is the select's value. */
function optionIndex(tag: string, prop: string, option: string): string {
  const entry = CATALOGUE.components.find((candidate) => candidate.tag === tag);
  const found = entry?.props.find((candidate) => candidate.name === prop)?.control;
  return found?.kind === "choice" ? String(found.options.indexOf(option)) : "none";
}

test.describe("the sandbox", () => {
  test("draws the first component in the frame, in the page's variation, shown only once drawn", async ({
    page,
  }) => {
    let frameLoads = 0;
    page.on("framenavigated", (navigated) => {
      if (navigated.url().endsWith(FRAME_PATH)) frameLoads += 1;
    });
    await page.goto("/sandbox/?idg-theme=ember&idg-design=glass&idg-ux=focus&idg-scheme=dark");
    // Until the frame has drawn, it is hidden under a note in the same place.
    await expect(page.locator(".sandbox-frame")).toHaveCSS("visibility", /hidden|visible/);
    await hydrated(page, "site-sandbox-page");
    await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
    await expect(page.locator(".sandbox-frame")).toHaveCSS("visibility", "visible");
    await expect(page.locator(".sandbox-stage-note")).toHaveCSS("visibility", "hidden");
    const frame = await previewFrame(page);
    // The example's text, and what the button reflects of its own defaults.
    await expect
      .poll(() => drawn(frame))
      .toBe('<idg-button variant="primary" size="md">Save</idg-button>');
    expect(await variationOf(page)).toEqual(["ember", "glass", "top-bar", "focus", "dark"]);
    expect(await variationOf(frame)).toEqual(await variationOf(page));
    await expect(page.locator(".sandbox-frame")).toHaveAttribute("title", "Preview of idg-button");
    // Hydrating the page does not load the frame a second time.
    await page.waitForTimeout(300);
    expect(frameLoads).toBe(1);
  });

  test("loads the frame once the page has hydrated, never from the prerendered page", async ({
    page,
  }) => {
    const prerendered = await (await page.request.get("/sandbox/")).text();
    const frameTag = /<iframe[^>]*class="sandbox-frame"[^>]*>/.exec(prerendered)?.[0] ?? "";
    expect(frameTag).toContain('sandbox="allow-scripts"');
    expect(frameTag).not.toContain("src=");
    const order: string[] = [];
    await page.exposeFunction("noteHydrated", () => order.push("hydrated"));
    await page.addInitScript(() => {
      void customElements.whenDefined("site-sandbox-page").then(async () => {
        // The script runs in the frame too, which has no page element.
        const element = document.querySelector<
          HTMLElement & {
            componentOnReady(): Promise<unknown>;
          }
        >("site-sandbox-page");
        if (element === null) return;
        await element.componentOnReady();
        (window as unknown as { noteHydrated(): void }).noteHydrated();
      });
    });
    page.on("request", (request) => {
      if (request.url().endsWith(FRAME_PATH)) order.push("frame");
    });
    await openSandbox(page);
    await page.waitForTimeout(300);
    expect(order).toEqual(["hydrated", "frame"]);
  });

  test("follows the page's variation as it changes", async ({ page }) => {
    const frame = await openSandbox(page);
    for (const theme of REGISTRY.theme.variations.map((variation) => variation.id).slice(0, 3)) {
      await page.evaluate((id) => {
        document.documentElement.setAttribute("data-theme", id);
        document.documentElement.setAttribute("data-scheme", "dark");
      }, theme);
      await expect.poll(() => variationOf(frame)).toEqual(await variationOf(page));
    }
  });

  test("sets each kind of property through its control, keeps the state in the address and restores it", async ({
    page,
  }) => {
    const frame = await openSandbox(page);
    const slot = page.getByRole("textbox", { name: "Default slot", exact: true });
    await control(page, "combobox", "variant").selectOption({ label: "danger" });
    await control(page, "checkbox", "disabled").check();
    await control(page, "textbox", "href").fill("/identity/");
    await slot.fill("<b>Delete</b> & more");
    const expected =
      '<idg-button variant="danger" size="md" disabled="" href="/identity/">&lt;b&gt;Delete&lt;/b&gt; &amp; more</idg-button>';
    await expect.poll(() => drawn(frame)).toBe(expected);
    const address = new URL(page.url()).hash;
    expect(address).toBe(
      "#v=1&component=idg-button&prop.variant=danger&prop.disabled=true&prop.href=%2Fidentity%2F&slot=%3Cb%3EDelete%3C%2Fb%3E+%26+more",
    );
    // A link of this state, opened anew, is the same state, in the preview and in the controls.
    const reopened = await openSandbox(page, `/sandbox/${address}`);
    await expect.poll(() => drawn(reopened)).toBe(expected);
    await expect(control(page, "combobox", "variant")).toHaveValue(
      optionIndex("idg-button", "variant", "danger"),
    );
    await expect(control(page, "checkbox", "disabled")).toBeChecked();
    await expect(control(page, "textbox", "href")).toHaveValue("/identity/");
    await expect(slot).toHaveValue("<b>Delete</b> & more");
  });

  test("keeps every edit made before the page has drawn the one before it, an address opened between them included", async ({
    page,
  }) => {
    const frame = await openSandbox(page);
    const slot = page.getByRole("textbox", { name: "Default slot", exact: true });
    const href = control(page, "textbox", "href");
    const inputs = [await href.elementHandle(), await slot.elementHandle()];
    // Edits fired back to back in one task, before the page renders again: each must start from the
    // last, not from the state the controls were last drawn with.
    await page.evaluate(([hrefInput, slotInput]) => {
      const type = (input: Element | null | undefined, value: string) =>
        (input?.getRootNode() as ShadowRoot).host.dispatchEvent(
          new CustomEvent("idgInput", { detail: { value } }),
        );
      type(hrefInput, "/identity/");
      type(slotInput, "First");
    }, inputs);
    const first = '<idg-button variant="primary" size="md" href="/identity/">First</idg-button>';
    await expect.poll(() => drawn(frame)).toBe(first);
    expect(new URL(page.url()).hash).toBe(
      "#v=1&component=idg-button&prop.href=%2Fidentity%2F&slot=First",
    );
    await expect(href).toHaveValue("/identity/");
    await expect(slot).toHaveValue("First");
    // An address opened, and an edit in the same task as its opening, before the page renders it:
    // the edit is made to the state opened.
    await page.evaluate((slotInput) => {
      window.addEventListener(
        "hashchange",
        () => {
          (slotInput?.getRootNode() as ShadowRoot).host.dispatchEvent(
            new CustomEvent("idgInput", { detail: { value: "Last" } }),
          );
        },
        { once: true },
      );
      window.location.hash = "v=1&component=idg-button&prop.variant=danger&slot=Other";
    }, inputs[1]);
    const last = '<idg-button variant="danger" size="md">Last</idg-button>';
    await expect.poll(() => drawn(frame)).toBe(last);
    expect(new URL(page.url()).hash).toBe(
      "#v=1&component=idg-button&prop.variant=danger&slot=Last",
    );
    await expect(href).toHaveValue("");
    await expect(slot).toHaveValue("Last");
    // Another component chosen, and the last one's controls edited in the same task: the edits are
    // to a component no longer open, and are dropped, whether or not the one opened has a property
    // of that name or a default slot.
    for (const tag of ["idg-link", "idg-icon"]) {
      await openSandbox(page, "/sandbox/#v=1&component=idg-button");
      const handles = [
        await page.getByRole("combobox", { name: "Component", exact: true }).elementHandle(),
        await href.elementHandle(),
        await slot.elementHandle(),
      ];
      await page.evaluate(
        ([[pickerSelect, hrefInput, slotInput], opened]) => {
          const host = (element: Element | null | undefined) =>
            (element?.getRootNode() as ShadowRoot).host;
          host(pickerSelect).dispatchEvent(
            new CustomEvent("idgChange", { detail: { value: opened } }),
          );
          host(hrefInput).dispatchEvent(
            new CustomEvent("idgInput", { detail: { value: "/elsewhere/" } }),
          );
          host(slotInput).dispatchEvent(
            new CustomEvent("idgInput", { detail: { value: "Stale text" } }),
          );
        },
        [handles, tag] as const,
      );
      const entry = CATALOGUE.components.find((candidate) => candidate.tag === tag);
      if (entry === undefined) throw new Error(`no ${tag} in the catalogue`);
      const reopened = await previewFrame(page);
      await expect.poll(() => drawn(reopened)).toContain(`<${tag}`);
      await page.waitForTimeout(300);
      expect(await drawn(reopened)).not.toMatch(/elsewhere|Stale text/);
      expect(new URL(page.url()).hash).toBe(`#${encodeState(startState(entry))}`);
      await expect(page.locator(".sandbox-stage-note")).not.toContainText("could not draw");
    }
  });

  test("unsets a property: draws the element anew without its attribute, and leaves it out of the address", async ({
    page,
  }) => {
    const frame = await openSandbox(
      page,
      "/sandbox/#v=1&component=idg-button&prop.href=%2Fidentity%2F&prop.disabled=true&slot=Save",
    );
    await expect
      .poll(() => drawn(frame))
      .toBe(
        '<idg-button disabled="" href="/identity/" variant="primary" size="md">Save</idg-button>',
      );
    await frame.evaluate(() => {
      Object.assign(document.querySelector("idg-button") ?? {}, { kept: true });
    });
    await control(page, "textbox", "href").fill("");
    await expect
      .poll(() => drawn(frame))
      .toBe('<idg-button disabled="" variant="primary" size="md">Save</idg-button>');
    expect(new URL(page.url()).hash).toBe("#v=1&component=idg-button&prop.disabled=true&slot=Save");
    // An element keeps a property it was given even once its attribute is gone, so it is drawn anew.
    expect(await frame.evaluate(() => "kept" in (document.querySelector("idg-button") ?? {}))).toBe(
      false,
    );
  });

  test("refuses an address of another scheme in a link, saying so, and any picture but the samples", async ({
    page,
  }) => {
    const frame = await openSandbox(page);
    const href = control(page, "textbox", "href");
    // Typed a key at a time: "javascript" alone is a relative address, which is no reason to keep it
    // once the text is refused.
    await href.pressSequentially("javascript:alert(1)");
    await expect(href).toHaveAccessibleDescription(/An http or https address/);
    await expect(href).toHaveAttribute("aria-invalid", "true");
    await expect
      .poll(() => drawn(frame))
      .toBe('<idg-button variant="primary" size="md">Save</idg-button>');
    // The address keeps the state the preview draws, without what was refused.
    expect(new URL(page.url()).hash).toBe("#v=1&component=idg-button&slot=Save");
    // A picture is chosen from the samples, so only an address can name another, and it is left out.
    const pictures = control(page, "combobox", "src");
    for (const refused of [
      "https://example.com/face.png",
      "/favicon.svg",
      "/assets/sandbox/../../favicon.svg",
      `${SAMPLE_PICTURES[0] ?? ""}?x`,
    ]) {
      const avatar = await openSandbox(
        page,
        `/sandbox/#v=1&component=idg-avatar&prop.name=Ada&prop.src=${encodeURIComponent(refused)}`,
      );
      await expect(page.locator(".sandbox-address-note")).toHaveText(
        "1 setting in the address could not be used and was left out.",
      );
      await expect(pictures).toHaveValue("unset");
      await expect
        .poll(() => drawn(avatar), { message: refused })
        .toBe('<idg-avatar name="Ada" size="md"></idg-avatar>');
    }
  });

  test("draws every component of the catalogue in the frame, with nothing logged in error", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const frame = await openSandbox(page);
    for (const entry of CATALOGUE.components) {
      await page.getByRole("combobox", { name: "Component", exact: true }).selectOption(entry.tag);
      await expect
        .poll(() =>
          frame.evaluate(() => document.querySelector(".sandbox-frame-root > *")?.localName),
        )
        .toBe(entry.tag);
      await expect(page.locator(".sandbox-frame")).toHaveAttribute(
        "title",
        `Preview of ${entry.tag}`,
      );
      // Every property is a control or is named with the reason it is not.
      await expect(page.locator(".sandbox-controls > .sandbox-control")).toHaveCount(
        entry.props.length,
      );
      await expect(page.locator(".sandbox-uncontrolled dt")).toHaveCount(entry.uncontrolled.length);
    }
  });

  test("draws every component with every controlled property set to a value its control takes, with nothing logged in error", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    for (const entry of CATALOGUE.components) {
      const props: Record<string, PropValue> = {};
      for (const prop of entry.props) props[prop.name] = acceptedValue(prop.control);
      const frame = await openSandbox(
        page,
        `/sandbox/#${encodeState({ tag: entry.tag, props, slot: entry.defaultSlot ? "Text" : "" })}`,
      );
      await expect(page.locator(".sandbox-address-note")).toBeHidden();
      // Every property is drawn as its attribute, and the element has rendered.
      await expect
        .poll(
          () =>
            frame.evaluate(
              (names) => {
                const element = document.querySelector(".sandbox-frame-root > *");
                return (
                  element?.classList.contains("hydrated") === true &&
                  names.every((name) => element.hasAttribute(name))
                );
              },
              entry.props.map((prop) => prop.attribute),
            ),
          { message: entry.tag },
        )
        .toBe(true);
    }
  });

  test("shows each sample picture in each picture property, and a brand's logo drawn from data", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const pictures = CATALOGUE.components.flatMap((entry) =>
      entry.props
        .filter((prop) => prop.control.kind === "choice" && prop.control.pictures === true)
        .map((prop) => ({ tag: entry.tag, prop: prop.name, start: entry.start.props })),
    );
    // An identity element's picture has no control: it is drawn only once a client signs in.
    expect(pictures.map(({ tag, prop }) => `${tag} ${prop}`)).toEqual(["idg-avatar src"]);
    for (const { tag, prop, start } of pictures) {
      for (const picture of SAMPLE_PICTURES) {
        const frame = await openSandbox(
          page,
          `/sandbox/#${encodeState({ tag, props: { ...start, [prop]: picture }, slot: "" })}`,
        );
        await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
        await expect
          .poll(() => paintedImages(frame), { message: `${tag} ${prop} ${picture}` })
          .toEqual([picture]);
      }
    }
    const frame = await openSandbox(
      page,
      `/sandbox/#${encodeState({ tag: "idg-brand-logo", props: { name: "Acme", logo: SAMPLE_LOGO }, slot: "" })}`,
    );
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    await expect.poll(() => paintedImages(frame)).toEqual(["data:image/svg+xml"]);
  });

  test("logs each event the component fires, its detail as text", async ({ page }) => {
    const frame = await openSandbox(page, "/sandbox/#component=idg-checkbox");
    await expect(page.locator(".sandbox-log")).toHaveText("No events yet.");
    // The example starts checked.
    await frame.locator("idg-checkbox").click();
    await expect(page.locator(".sandbox-log li")).toHaveText([
      'idgChange {"checked": false, "value": "on"}',
    ]);
    await frame.locator("idg-checkbox").click();
    await expect(page.locator(".sandbox-log li")).toHaveText([
      'idgChange {"checked": false, "value": "on"}',
      'idgChange {"checked": true, "value": "on"}',
    ]);
    await page.getByRole("button", { name: "Clear the log" }).click();
    await expect(page.locator(".sandbox-log")).toHaveText("No events yet.");
  });

  test("sizes the frame to its content, within bounds, in one step, and settles", async ({
    page,
  }) => {
    await recordFrameHeights(page);
    const frame = await openSandbox(page, "/sandbox/#component=idg-card");
    // The browser does not lay out a frame of another origin while it is out of view, so the frame
    // reports its height once it is in view.
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    const content = () =>
      frame.evaluate(() =>
        Math.ceil(
          document.querySelector(".sandbox-frame-root")?.getBoundingClientRect().height ?? 0,
        ),
      );
    await expect
      .poll(async () => Number(await page.locator(".sandbox-frame").getAttribute("height")))
      .toBe(Math.min(1600, Math.max(128, await content())));
    const settled = await page.locator(".sandbox-frame").getAttribute("height");
    await page.waitForTimeout(500);
    expect(await page.locator(".sandbox-frame").getAttribute("height")).toBe(settled);
    expect(Number(settled)).toBeGreaterThan(128);
    const box = await page.locator(".sandbox-frame").boundingBox();
    expect(box?.height).toBe(Number(settled));
    expect(await frameHeights(page)).toEqual([Number(settled)]);
  });

  test("holds a preview that grows with the frame's height on a stage it scrolls in, in two steps, settled after a change", async ({
    page,
  }) => {
    await recordFrameHeights(page);
    const frame = await openSandbox(
      page,
      "/sandbox/#v=1&component=idg-cover&prop.minHeight=screen",
    );
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    const stage = await page.evaluate(() =>
      Math.max(128, Math.min(600, Math.floor(window.innerHeight * 0.75))),
    );
    // One step to the content's height, which grows with it, then the stage, and nothing more.
    await expect.poll(async () => (await frameHeights(page)).at(-1)).toBe(stage);
    await page.waitForTimeout(500);
    const steps = await frameHeights(page);
    expect(steps).toEqual([steps[0], stage]);
    expect(steps[0]).toBeGreaterThan(128);
    await page.getByRole("textbox", { name: "Default slot", exact: true }).fill("More");
    await expect.poll(() => drawn(frame)).toContain("More");
    await page.waitForTimeout(500);
    expect(await frameHeights(page)).toEqual(steps);
    expect(
      await frame.evaluate(
        () => document.documentElement.scrollHeight > document.documentElement.clientHeight,
      ),
    ).toBe(true);
  });

  test("holds idg-layout, which grows with the frame's height too, on the stage in two steps", async ({
    page,
  }) => {
    await recordFrameHeights(page);
    await openSandbox(page, "/sandbox/#v=1&component=idg-layout");
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    const stage = await page.evaluate(() =>
      Math.max(128, Math.min(600, Math.floor(window.innerHeight * 0.75))),
    );
    await expect.poll(async () => (await frameHeights(page)).at(-1)).toBe(stage);
    await page.waitForTimeout(500);
    const steps = await frameHeights(page);
    expect(steps).toEqual([steps[0], stage]);
    expect(steps[0]).toBeGreaterThan(128);
  });

  // A card whose text wraps to more lines as the window narrows, and a form that rearranges.
  const WRAPPING = {
    "idg-card": `v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
    "idg-sign-in": "component=idg-sign-in",
  };
  for (const [tag, address] of Object.entries(WRAPPING)) {
    test(`sizes ${tag} to its content in one step as the window narrows and in one as it widens, never holding it`, async ({
      page,
    }) => {
      await recordFrameHeights(page);
      const frame = await openSandbox(page, `/sandbox/#${address}`);
      await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
      const content = () =>
        frame.evaluate(() =>
          Math.ceil(
            document.querySelector(".sandbox-frame-root")?.getBoundingClientRect().height ?? 0,
          ),
        );
      const frameHeight = async () =>
        Number(await page.locator(".sandbox-frame").getAttribute("height"));
      await expect.poll(async () => (await frameHeights(page)).length).toBe(1);
      const wide = await frameHeight();
      expect(wide).toBe(await content());
      await page.setViewportSize({ width: 700, height: 720 });
      await expect.poll(async () => (await frameHeights(page)).length).toBe(2);
      await page.waitForTimeout(500);
      const narrow = await frameHeight();
      expect(narrow).toBe(await content());
      expect(narrow).not.toBe(wide);
      await page.setViewportSize({ width: 1280, height: 720 });
      await expect.poll(async () => (await frameHeights(page)).length).toBe(3);
      await page.waitForTimeout(500);
      expect(await frameHeights(page)).toEqual([wide, narrow, wide]);
      expect(await content()).toBe(wide);
    });
  }

  test("grows the frame with content that grows by itself past the stage's height, up to its bound", async ({
    page,
  }) => {
    await recordFrameHeights(page);
    const frame = await openSandbox(
      page,
      `/sandbox/#v=1&component=idg-card&slot=${encodeURIComponent(LONG_TEXT)}`,
    );
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    await expect.poll(async () => (await frameHeights(page)).length).toBe(1);
    const [first] = await frameHeights(page);
    // The element changes itself: nothing the page sent, and no height it set.
    const grown = await frame.evaluate(() => {
      const card = document.querySelector(".sandbox-frame-root > *");
      card?.append(" Sample text that runs on.".repeat(160));
      return Math.ceil(
        document.querySelector(".sandbox-frame-root")?.getBoundingClientRect().height ?? 0,
      );
    });
    expect(grown).toBeGreaterThan(600);
    expect(grown).toBeLessThan(1600);
    await expect.poll(async () => (await frameHeights(page)).length).toBe(2);
    await page.waitForTimeout(500);
    expect(await frameHeights(page)).toEqual([first, grown]);
    expect(
      await frame.evaluate(
        () => document.documentElement.scrollHeight > document.documentElement.clientHeight,
      ),
    ).toBe(false);
  });

  test("keeps a link or a form in the preview from taking the frame off its page", async ({
    page,
  }) => {
    const frame = await openSandbox(
      page,
      "/sandbox/#v=1&component=idg-link&prop.href=https%3A%2F%2Fexample.com%2F&slot=Away",
    );
    await frame.locator("idg-link").click();
    await frame.locator("idg-link").press("Enter");
    await page.waitForTimeout(300);
    expect(frame.url()).toMatch(/\/sandbox\/frame\/$/);
    await expect.poll(() => drawn(frame)).toContain("Away");
  });

  test("opens a component tried from the catalogue, its heading in view below the bar and focused", async ({
    page,
  }) => {
    const frame = await openSandbox(page);
    await page.getByRole("button", { name: "Try idg-badge" }).click();
    await expect.poll(() => drawn(frame)).toContain("<idg-badge");
    await expect(page.locator("#workbench-title")).toBeFocused();
    await expect(page.locator("#workbench-title")).toBeInViewport();
    const [headingTop, barBottom] = await page.evaluate(() => {
      const bar = document.querySelector("idg-layout")?.shadowRoot?.querySelector("header");
      return [
        document.querySelector("#workbench-title")?.getBoundingClientRect().top ?? 0,
        bar === null || bar === undefined || getComputedStyle(bar).position === "static"
          ? 0
          : bar.getBoundingClientRect().bottom,
      ];
    });
    expect(headingTop).toBeGreaterThanOrEqual(barBottom);
  });

  test("draws every Try button in idg-button's small ghost look, whose rules head the sandbox's stylesheet", async ({
    page,
  }) => {
    await openSandbox(page);
    const tries = page.locator(".sandbox-try");
    await expect(tries).toHaveCount(CATALOGUE.components.length);
    expect(
      new Set(
        await tries.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("class"))),
      ),
    ).toEqual(
      new Set([
        "needs-script sandbox-try idg-button-look idg-button-look-sm idg-button-look-ghost",
      ]),
    );
    expect(
      new Set(
        await tries.evaluateAll((buttons) =>
          buttons.map((button) =>
            [...button.children].map((child) => child.getAttribute("class")).join(" "),
          ),
        ),
      ),
    ).toEqual(new Set(["idg-button-look-label"]));
    const lookRules = await page.evaluate(() => {
      const sheet = [...document.styleSheets].find((each) =>
        each.href?.endsWith("/assets/sandbox.css"),
      );
      const selectors = (rules: CSSRuleList): string[] =>
        [...rules].flatMap((rule) =>
          rule instanceof CSSStyleRule
            ? [rule.selectorText]
            : rule instanceof CSSGroupingRule
              ? selectors(rule.cssRules)
              : [],
        );
      return selectors(sheet?.cssRules ?? new CSSRuleList()).filter((selector) =>
        selector.includes("idg-button-look"),
      );
    });
    expect(lookRules).toEqual([
      ".idg-button-look",
      ".idg-button-look",
      ".idg-button-look[hidden]",
      ".idg-button-look",
      ".idg-button-look:focus-visible",
      '.idg-button-look:disabled, .idg-button-look[aria-disabled="true"]',
      '.idg-button-look[aria-busy="true"]',
      ".idg-button-look",
      ".idg-button-look",
      ".idg-button-look",
      ".idg-button-look",
      ".idg-button-look-sm",
      ".idg-button-look-ghost",
      '.idg-button-look:not(:disabled):not([aria-disabled="true"]):hover',
      '.idg-button-look-ghost:not(:disabled):not([aria-disabled="true"]):hover',
      '.idg-button-look:not(:disabled):not([aria-disabled="true"]):active',
      '.idg-button-look:disabled, .idg-button-look[aria-disabled="true"]',
      ".idg-button-look-label",
    ]);
    await expect(tries.first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  });
});

test.describe("the sandbox's isolation", () => {
  test("gives the frame an opaque origin that cannot read the site's storage, cookies or page", async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.setItem("secret", "s3");
      document.cookie = "session=s3; path=/";
    });
    const frame = await openSandbox(page);
    expect(
      await frame.evaluate(() => {
        const attempt = (read: () => unknown) => {
          try {
            return String(read());
          } catch (error) {
            return (error as Error).name;
          }
        };
        return {
          origin: self.origin,
          storage: attempt(() => localStorage.getItem("secret")),
          session: attempt(() => sessionStorage.length),
          cookie: attempt(() => document.cookie),
          parentPage: attempt(() => window.parent.document.title),
          parentStorage: attempt(() => window.parent.localStorage.getItem("secret")),
        };
      }),
    ).toEqual({
      origin: "null",
      storage: "SecurityError",
      session: "SecurityError",
      cookie: "SecurityError",
      parentPage: "SecurityError",
      parentStorage: "SecurityError",
    });
    await expect(page.locator(".sandbox-frame")).toHaveAttribute("sandbox", "allow-scripts");
  });

  test("ignores hostile messages to the frame, and draws markup in a valid one as text", async ({
    page,
  }) => {
    const frame = await openSandbox(page);
    const before = await settledDrawing(frame);
    const envelope = {
      protocol: SANDBOX_PROTOCOL,
      version: SANDBOX_PROTOCOL_VERSION,
      type: "render",
    };
    const variation = {
      theme: "aurora",
      design: "flat",
      layout: "top-bar",
      ux: "comfortable",
      scheme: "light",
    };
    const hostile = [
      "<img src=x onerror=alert(1)>",
      null,
      [envelope],
      { ...envelope, version: 2, variation, preview: { tag: "idg-badge", props: {}, slot: "" } },
      { ...envelope, variation, preview: { tag: "script", props: {}, slot: "alert(1)" } },
      { ...envelope, variation, preview: { tag: "img", props: { onerror: "alert(1)" }, slot: "" } },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: { onclick: "alert(1)" }, slot: "" },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: { href: "javascript:alert(1)" }, slot: "" },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: { variant: { toString: 1 } }, slot: "" },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: {}, slot: "x".repeat(2_000_000) },
      },
    ];
    await page.evaluate(
      ([messages, base]) => {
        const target = document.querySelector("iframe")?.contentWindow;
        for (const message of messages) target?.postMessage(message, "*");
        // Made here, so the property named __proto__ is the message's own and is posted as such.
        const polluting = JSON.parse(
          '{"tag":"idg-button","props":{"__proto__":{"polluted":1}},"slot":""}',
        ) as unknown;
        target?.postMessage({ ...base, preview: polluting }, "*");
      },
      [hostile, { ...envelope, variation }] as const,
    );
    // A valid message from the frame itself, not its parent, is ignored as well.
    await frame.evaluate(
      ([message]) => {
        window.postMessage(message, "*");
      },
      [{ ...envelope, variation, preview: { tag: "idg-badge", props: {}, slot: "from myself" } }],
    );
    await page.waitForTimeout(300);
    await expect.poll(() => drawn(frame)).toBe(before);
    expect(await frame.evaluate(() => ({}))).toEqual({});
    expect(
      await frame.evaluate(() => (Object.prototype as Record<string, unknown>).polluted),
    ).toBeUndefined();
    // Markup in a valid message is text.
    await page.evaluate(
      ([message]) => {
        document.querySelector("iframe")?.contentWindow?.postMessage(message, "*");
      },
      [
        {
          ...envelope,
          variation,
          preview: { tag: "idg-badge", props: {}, slot: "<img src=x onerror=alert(1)>" },
        },
      ],
    );
    // Polled until the badge has rendered and reflected its defaults, not the moment it is drawn.
    await expect
      .poll(() => drawn(frame))
      .toBe(
        '<idg-badge variant="neutral" size="md">&lt;img src=x onerror=alert(1)&gt;</idg-badge>',
      );
    expect(await frame.locator("img").count()).toBe(0);
  });

  test("ignores hostile messages to the page, and shows markup in an event's detail as text", async ({
    page,
  }) => {
    const frame = await openSandbox(page, "/sandbox/#component=idg-checkbox");
    const envelope = { protocol: SANDBOX_PROTOCOL, version: SANDBOX_PROTOCOL_VERSION };
    const height = await page.locator(".sandbox-frame").getAttribute("height");
    // From the page itself, not the frame: ignored, however well formed.
    await page.evaluate(
      (message) => {
        window.postMessage(message, "*");
      },
      { ...envelope, type: "event", tag: "idg-checkbox", name: "idgChange", detail: "forged" },
    );
    // From the frame, but of the wrong shape, an undeclared event or another component.
    await frame.evaluate(
      (messages) => {
        for (const message of messages) window.parent.postMessage(message, "*");
      },
      [
        { ...envelope, type: "event", tag: "idg-checkbox", name: "click", detail: "x" },
        { ...envelope, type: "event", tag: "idg-button", name: "idgChange", detail: "x" },
        {
          ...envelope,
          type: "event",
          tag: "idg-checkbox",
          name: "idgChange",
          detail: { html: "<b>" },
        },
        {
          ...envelope,
          type: "event",
          tag: "idg-checkbox",
          name: "idgChange",
          detail: "x".repeat(100_000),
        },
        { ...envelope, type: "size", height: 1e9 },
        { ...envelope, type: "size", height: "100" },
        {
          ...envelope,
          version: 0,
          type: "event",
          tag: "idg-checkbox",
          name: "idgChange",
          detail: "x",
        },
        { ...envelope, type: "refused", reason: "<img src=x onerror=alert(1)>" },
        "<img src=x onerror=alert(1)>",
      ],
    );
    await page.waitForTimeout(300);
    await expect(page.locator(".sandbox-log")).toHaveText("No events yet.");
    expect(await page.locator(".sandbox-frame").getAttribute("height")).toBe(height);
    // A well-formed event from the frame whose detail holds markup is shown as text.
    await frame.evaluate(
      (message) => {
        window.parent.postMessage(message, "*");
      },
      {
        ...envelope,
        type: "event",
        tag: "idg-checkbox",
        name: "idgChange",
        detail: "<img src=x onerror=alert(1)>",
      },
    );
    await expect(page.locator(".sandbox-log li")).toHaveText([
      "idgChange <img src=x onerror=alert(1)>",
    ]);
    expect(await page.locator(".sandbox-log img").count()).toBe(0);
  });

  test("reads a hostile address as text, sets nothing it refuses and says how much it left out", async ({
    page,
  }) => {
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs += 1;
      void dialog.dismiss();
    });
    const frame = await openSandbox(
      page,
      "/sandbox/#v=1&component=idg-button&slot=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&prop.href=javascript%3Aalert(1)&prop.__proto__=x&prop.onclick=alert(1)&prop.variant=%3Cscript%3E",
    );
    await expect
      .poll(() => drawn(frame))
      .toBe(
        '<idg-button variant="primary" size="md">&lt;img src=x onerror=alert(1)&gt;</idg-button>',
      );
    await expect(page.locator(".sandbox-address-note")).toHaveText(
      "4 settings in the address could not be used and were left out.",
    );
    expect(await page.locator("main img").count()).toBe(0);
    expect(dialogs).toBe(0);
    expect(
      await page.evaluate(() => (Object.prototype as Record<string, unknown>).x),
    ).toBeUndefined();
    // An address of an unknown component, or far too long, opens the first component.
    await openSandbox(page, `/sandbox/#component=${"x".repeat(20_000)}`);
    await expect(page.locator("#workbench-title")).toHaveText("idg-button");
  });

  test("lets the frame be framed by the site's sandbox page, and lets no page frame any other", async ({
    page,
  }) => {
    const frame = await openSandbox(page);
    expect(frame.url()).toMatch(/\/sandbox\/frame\/$/);
    const headers = (await page.request.get(FRAME_PATH)).headers();
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'self'");
    expect(headers["content-security-policy"]).toContain("form-action 'none'");
    expect(headers["content-security-policy"]).not.toContain("connect-src");
    expect(headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(headers["access-control-allow-origin"]).toBeUndefined();
    for (const asset of ["/build/site.esm.js", "/assets/tokens.css", "/assets/sandbox-frame.css"]) {
      const asked = (await page.request.get(asset)).headers();
      expect(asked["access-control-allow-origin"], asset).toBe("*");
      expect(asked["access-control-allow-credentials"], asset).toBeUndefined();
      expect(asked["cross-origin-resource-policy"], asset).toBe("same-origin");
    }
    for (const other of ["/", "/sandbox/", "/assets/site.css"]) {
      expect(
        (await page.request.get(other)).headers()["access-control-allow-origin"],
        other,
      ).toBeUndefined();
    }
  });
});

// The fixture fails a test on any console error; these tests expect one, the browser's refusal, and
// check it is exactly that.
plain.describe("framing anything else", () => {
  plain(
    "is refused: the sandbox page may frame only its own origin, whose other pages refuse it",
    async ({ page, baseURL }) => {
      const origin = new URL(baseURL ?? "http://invalid").origin;
      const errors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      // Each policy violation the page reports, as the page's own event gives it.
      await page.addInitScript(() => {
        const seen: object[] = [];
        Object.defineProperty(window, "violations", { value: seen });
        document.addEventListener("securitypolicyviolation", (event) => {
          seen.push({
            directive: event.effectiveDirective,
            blocked: event.blockedURI,
            document: event.documentURI,
          });
        });
      });
      const violations = () =>
        page.evaluate(() => (window as unknown as { violations: object[] }).violations);
      const frameAddresses = () => page.frames().map((frame) => frame.url());

      await page.goto("/sandbox/");
      await hydrated(page, "site-sandbox-page");
      await page.evaluate(() => {
        for (const src of ["/identity/", "https://example.com/"]) {
          const frame = document.createElement("iframe");
          frame.src = src;
          document.body.append(frame);
        }
      });
      // The other origin is refused by the sandbox page's own policy; the site's other page refuses
      // to be framed, which its policy reports, not the page that framed it.
      await expect.poll(violations).toEqual([
        {
          directive: "frame-src",
          blocked: "https://example.com",
          document: `${origin}/sandbox/`,
        },
      ]);
      // The two frames load at once, so their errors come in either order.
      await expect
        .poll(() => [...errors].sort())
        .toEqual(
          [
            "Framing 'https://example.com/' violates the following Content Security Policy directive: \"frame-src 'self'\". The request has been blocked.\n",
            `Framing '${origin}/' violates the following Content Security Policy directive: "frame-ancestors 'none'". The request has been blocked.\n`,
          ].sort(),
        );
      expect(frameAddresses()).toEqual([
        `${origin}/sandbox/`,
        `${origin}${FRAME_PATH}`,
        "chrome-error://chromewebdata/",
        "chrome-error://chromewebdata/",
      ]);

      // A page of the site that is not the sandbox frames nothing at all, the frame included.
      errors.length = 0;
      await page.goto("/identity/");
      await hydrated(page, "site-content-page");
      await page.evaluate(() => {
        const frame = document.createElement("iframe");
        frame.src = "/sandbox/frame/";
        document.body.append(frame);
      });
      await expect.poll(violations).toEqual([
        {
          directive: "frame-src",
          blocked: `${origin}${FRAME_PATH}`,
          document: `${origin}/identity/`,
        },
      ]);
      expect(frameAddresses()).toEqual([`${origin}/identity/`, "chrome-error://chromewebdata/"]);
    },
  );
  test("says so when the frame never answers, and still links each component's reference page", async ({
    page,
  }) => {
    // A frame whose script never runs, as in an engine that will not run it in a sandboxed frame.
    await page.route("**/sandbox/frame/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Silent</title>" }),
    );
    await page.goto("/sandbox/");
    await hydrated(page, "site-sandbox-page");
    const note = page.locator(".sandbox-stage-note");
    await expect(note).toHaveText("Loading the preview…");
    await expect(note).toHaveText(
      "The preview has not started: it needs a browser that runs scripts in a sandboxed frame. Each component's reference page shows it with an example.",
      { timeout: 15_000 },
    );
    await expect(page.locator(".sandbox-stage")).not.toHaveClass(/is-shown/);
    await expect(page.getByRole("link", { name: "idg-button", exact: true })).toHaveAttribute(
      "href",
      "/components/idg-button/",
    );
  });
});

test.describe("the sandbox's frame alone", () => {
  test("says, opened by itself, that it draws the sandbox's previews", async ({ page }) => {
    await page.goto(FRAME_PATH);
    await hydrated(page, "site-sandbox-frame");
    // A document of its own, with its main landmark.
    await expect(page.getByRole("main")).toHaveCount(1);
    await expectNoAxeViolations(page);
    await expect(page.locator(".sandbox-frame-note")).toHaveText(
      "This page draws the sandbox's previews, inside the sandbox page at /sandbox/, which tells it what to draw.",
    );
  });
});

test.describe("the sandbox without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("says the preview needs JavaScript and links every component to its reference page", async ({
    page,
  }) => {
    await page.goto("/sandbox/");
    await expect(page.locator(".sandbox-script-note")).toBeVisible();
    await expect(page.locator(".sandbox-workbench")).toBeHidden();
    await expect(page.locator(".sandbox-try").first()).toBeHidden();
    const links = await page
      .locator(".sandbox-catalogue-list a")
      .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute("href")));
    expect(links).toEqual(CATALOGUE.components.map((entry) => `/components/${entry.tag}/`));
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    await page.goto(FRAME_PATH);
    await expect(page.locator(".sandbox-frame-note")).toHaveText(
      "The live preview needs JavaScript.",
    );
  });
});

test.describe("the sandbox's accessibility", () => {
  for (const layout of LAYOUTS) {
    for (const scheme of ["light", "dark"] as const) {
      test(`passes axe with its preview drawn in ${layout}, ${scheme}`, async ({ page }) => {
        test.setTimeout(60_000);
        const frame = await openSandbox(
          page,
          `/sandbox/?idg-layout=${layout}&idg-scheme=${scheme}#component=idg-checkbox`,
        );
        // A control set, so its state is checked as well, and the preview redrawn before it is used.
        const before = await settledDrawing(frame);
        await control(page, "checkbox", "required").check();
        await expect.poll(() => drawn(frame)).not.toBe(before);
        // A click while the redrawn preview is still being laid out can miss, so it is tried
        // again until the log has an event; only that the log shows one matters here.
        await expect(async () => {
          await frame.locator("idg-checkbox").click();
          await expect(page.locator(".sandbox-log li")).not.toHaveCount(0, { timeout: 2_000 });
        }).toPass();
        await expectNoAxeViolations(page);
      });
    }
  }
});
