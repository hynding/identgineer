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
import { watchPolicyViolations } from "./policy-violations";
import { FRAME_PATH, drawn, measured, openSandbox, previewFrame } from "./sandbox-page";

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

/**
 * Records in the frame, in `window.pageMessages`, the type of each message the page sends it, before
 * the frame's own script hears it.
 */
async function recordPageMessages(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window.parent === window) return;
    const types: unknown[] = [];
    Object.assign(window, { pageMessages: types });
    window.addEventListener(
      "message",
      (event) => {
        types.push((event.data as { type?: unknown }).type);
      },
      true,
    );
  });
}

/** The types of the messages the page has sent the frame, in order. */
function pageMessages(frame: Frame): Promise<unknown[]> {
  return frame.evaluate(() => (window as unknown as { pageMessages: unknown[] }).pageMessages);
}

/** The height the visitor sees the frame at: the stage's, inside its border. */
function shownHeightOf(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelector(".sandbox-stage")?.clientHeight ?? 0);
}

/**
 * What a visitor can change in a preview's element by using it: whether it is open or checked, and
 * whether the native dialog inside it is open.
 */
function visitorState(frame: Frame, tag: string) {
  return frame.evaluate((name) => {
    const element = document.querySelector<HTMLElement & { open?: boolean; checked?: boolean }>(
      name,
    );
    return {
      open: element?.open,
      checked: element?.checked,
      dialog: element?.shadowRoot?.querySelector("dialog")?.open,
    };
  }, tag);
}

/** Previews a visitor changes from inside the frame, and a property each has besides. */
const VISITOR_CHANGES: readonly {
  readonly tag: string;
  readonly address: string;
  readonly act: (frame: Frame) => Promise<void>;
  readonly edit: { readonly name: string; readonly value: string };
  /** What the visitor did is read back into a control, which draws the preview once more. */
  readonly readBack?: string;
}[] = [
  {
    // The example starts open.
    tag: "idg-accordion-item",
    address: "component=idg-accordion-item",
    act: (frame) => frame.locator("idg-accordion-item").getByRole("button").click(),
    edit: { name: "heading", value: "Returns" },
  },
  {
    // The example starts checked.
    tag: "idg-checkbox",
    address: "component=idg-checkbox",
    act: (frame) => frame.locator("idg-checkbox").click(),
    edit: { name: "name", value: "newsletter" },
  },
  {
    tag: "idg-dialog",
    address: "v=1&component=idg-dialog&prop.heading=Discard&prop.open=true&slot=Lost",
    act: (frame) => frame.locator("idg-dialog").getByRole("button").first().press("Escape"),
    edit: { name: "heading", value: "Keep" },
    readBack: "open",
  },
];

/**
 * Waits, for a preview that reads what the visitor did back into a control, until the control says
 * so and the preview has been drawn with it, so that this drawing is not taken for a later one.
 */
async function readBackDrawn(
  page: Page,
  frame: Frame,
  readBack: string | undefined,
  sentBefore: number,
): Promise<void> {
  if (readBack === undefined) return;
  await expect(control(page, "checkbox", readBack)).not.toBeChecked();
  await expect.poll(async () => (await pageMessages(frame)).slice(sentBefore)).toEqual(["render"]);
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

  test("shows the preview where it stays from the moment it is shown, with no note of the frame's above it, out of view too", async ({
    page,
  }) => {
    // Out of view, the browser renders nothing of the frame, so a note taken out by a render
    // would still be there once the frame came into view, and move the preview as it went.
    await page.setViewportSize({ width: 1280, height: 400 });
    const frame = await openSandbox(page, "/sandbox/#component=idg-checkbox");
    const layout = () =>
      frame.evaluate(() => {
        const note = document.querySelector(".sandbox-frame-note");
        return {
          note: note !== null && note.getBoundingClientRect().height > 0,
          preview: document.querySelector(".sandbox-frame-root")?.getBoundingClientRect().top,
        };
      });
    const shown = await layout();
    await measured(page);
    await page.waitForTimeout(300);
    expect([shown, await layout()]).toEqual([
      { note: false, preview: 0 },
      { note: false, preview: 0 },
    ]);
  });

  // Issue 114. The previewed component, not only the stage's edge, is in the window as the page
  // loads, at common laptop and desktop windows from 1280x720 and on a phone.
  for (const size of [
    { width: 1280, height: 720 },
    { width: 1280, height: 800 },
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
    { width: 1536, height: 864 },
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
  ] as const) {
    test(`shows the previewed component whole in the window on load at ${String(size.width)}x${String(size.height)}`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const frame = await openSandbox(page, "/sandbox/");
      // Measured where it is, without being scrolled to: the frame is in the window.
      await expect(page.locator(".sandbox-stage")).not.toHaveClass(/is-measuring/);
      const top = await page.evaluate(
        () => document.querySelector(".sandbox-frame")?.getBoundingClientRect().top ?? Infinity,
      );
      const component = await frame.evaluate(() => {
        const drawn = document.querySelector(".sandbox-frame-root")?.firstElementChild;
        if (!drawn) throw new Error("nothing drawn");
        const { top: start, bottom, height } = drawn.getBoundingClientRect();
        return { start, bottom, height };
      });
      expect(component.height).toBeGreaterThan(0);
      expect(top + component.start).toBeGreaterThanOrEqual(0);
      expect(top + component.bottom).toBeLessThanOrEqual(size.height);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });
  }

  // Issue 127. The stage holds the note "Loading the preview…" and the frame in one cell, and while
  // the frame is measured at its most the cell is as tall as that, cut to the stage's height: the
  // note's place must not depend on the cell's height, or it leaves the window as the frame is
  // measured. Its place is read as each class of the stage changes, so the step is never missed.
  for (const { layout, size } of [
    { layout: "top-bar", size: { width: 768, height: 1024 } },
    { layout: "dashboard", size: { width: 1280, height: 800 } },
    { layout: "top-bar", size: { width: 390, height: 844 } },
  ] as const) {
    test(`keeps the stage's note where the server drew it while the frame is measured and shown, in ${layout} at ${String(size.width)}x${String(size.height)}`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const places: string[] = [];
        Object.assign(window, { notePlaces: places });
        const read = () => {
          const stage = document.querySelector(".sandbox-stage");
          const note = stage?.querySelector(".sandbox-stage-note");
          if (!stage || !note) return;
          const offset = Math.round(
            note.getBoundingClientRect().top - stage.getBoundingClientRect().top,
          );
          places.push(`${stage.className.replace(/\s+/g, " ")}: ${String(offset)}`);
        };
        new MutationObserver(read).observe(document, {
          subtree: true,
          attributes: true,
          attributeFilter: ["class"],
        });
        document.addEventListener("DOMContentLoaded", read);
      });
      await page.setViewportSize(size);
      await openSandbox(page, `/sandbox/?idg-layout=${layout}#v=1&component=idg-button`);
      await measured(page);
      const places = await page.evaluate(
        () => (window as unknown as { notePlaces: string[] }).notePlaces,
      );
      expect(places.some((place) => place.includes("is-measuring"))).toBe(true);
      const offsets = new Set(places.map((place) => place.split(": ")[1]));
      expect([...offsets], places.join("\n")).toHaveLength(1);
    });
  }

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
      '<idg-button variant="danger" size="md" href="/identity/" disabled="">&lt;b&gt;Delete&lt;/b&gt; &amp; more</idg-button>';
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

  test("keeps every edit made before the page has drawn the one before it, and drops an edit from a control drawn before an address opened between them", async ({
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
    // the edit comes from a control drawn for the state before, so it is dropped whole, and the
    // state opened is kept as the address gives it.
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
    const opened = '<idg-button variant="danger" size="md">Other</idg-button>';
    await expect.poll(() => drawn(frame)).toBe(opened);
    expect(new URL(page.url()).hash).toBe(
      "#v=1&component=idg-button&prop.variant=danger&slot=Other",
    );
    await expect(href).toHaveValue("");
    await expect(slot).toHaveValue("Other");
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
        '<idg-button href="/identity/" variant="primary" size="md" disabled="">Save</idg-button>',
      );
    await frame.evaluate(() => {
      Object.assign(document.querySelector("idg-button") ?? {}, { kept: true });
    });
    await control(page, "textbox", "href").fill("");
    await expect
      .poll(() => drawn(frame))
      .toBe('<idg-button variant="primary" size="md" disabled="">Save</idg-button>');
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
        `/sandbox/#${encodeState({ tag: entry.tag, props, slots: entry.start.slots })}`,
      );
      await expect(page.locator(".sandbox-address-note")).toBeHidden();
      // Every property is drawn: a boolean as the property it is, the rest as their attributes, and
      // the element has rendered.
      await expect
        .poll(
          () =>
            frame.evaluate(
              (drawnProps) => {
                const element = document.querySelector(".sandbox-frame-root > *");
                return (
                  element?.classList.contains("hydrated") === true &&
                  drawnProps.every((prop) =>
                    prop.boolean
                      ? (element as unknown as Record<string, unknown>)[prop.name] === true
                      : element.hasAttribute(prop.attribute),
                  )
                );
              },
              entry.props.map((prop) => ({
                name: prop.name,
                attribute: prop.attribute,
                boolean: prop.control.kind === "boolean",
              })),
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
          `/sandbox/#${encodeState({ tag, props: { ...start, [prop]: picture }, slots: {} })}`,
        );
        await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
        await expect
          .poll(() => paintedImages(frame), { message: `${tag} ${prop} ${picture}` })
          .toEqual([picture]);
      }
    }
    const frame = await openSandbox(
      page,
      `/sandbox/#${encodeState({ tag: "idg-brand-logo", props: { name: "Acme", logo: SAMPLE_LOGO }, slots: {} })}`,
    );
    await page.locator(".sandbox-frame").scrollIntoViewIfNeeded();
    await expect.poll(() => paintedImages(frame)).toEqual(["data:image/svg+xml"]);
  });

  for (const { tag, address, act, edit, readBack } of VISITOR_CHANGES) {
    test(`keeps what the visitor did in ${tag} through a window height change and an edit of another property`, async ({
      page,
    }) => {
      await recordPageMessages(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      const frame = await openSandbox(page, `/sandbox/#${address}`);
      await measured(page);
      const start = await visitorState(frame, tag);
      const sentBefore = (await pageMessages(frame)).length;
      await act(frame);
      await expect.poll(() => visitorState(frame, tag)).not.toEqual(start);
      await readBackDrawn(page, frame, readBack, sentBefore);
      const done = await visitorState(frame, tag);
      const sent = (await pageMessages(frame)).length;
      // Taller by as much as a phone's address bar, which moves the most: the frame is measured
      // again, and sent nothing that would draw.
      await page.setViewportSize({ width: 1280, height: 956 });
      await expect.poll(async () => (await pageMessages(frame)).slice(sent)).toEqual(["measure"]);
      await measured(page);
      await expect(page.locator(".sandbox-frame")).toHaveAttribute(
        "height",
        String(await shownHeightOf(page)),
      );
      expect(await visitorState(frame, tag)).toEqual(done);
      await control(page, "textbox", edit.name).fill(edit.value);
      await expect.poll(() => drawn(frame)).toContain(`="${edit.value}"`);
      await measured(page);
      expect((await pageMessages(frame)).slice(sent)).toEqual(["measure", "render"]);
      expect(await visitorState(frame, tag)).toEqual(done);
    });
  }

  for (const { tag, address, act } of VISITOR_CHANGES.filter(({ tag }) =>
    ["idg-accordion-item", "idg-checkbox"].includes(tag),
  )) {
    for (const [way, reopen] of [
      [
        "Start again",
        async (page: Page) => {
          const button = page.getByRole("button", { name: "Start again" });
          await button.scrollIntoViewIfNeeded();
          const before = await page.evaluate(() => scrollY);
          await button.click();
          // The visitor stays where they were, on the button they pressed.
          await expect(page.getByRole("button", { name: "Start again" })).toBeFocused();
          expect(await page.evaluate(() => scrollY)).toBe(before);
        },
      ],
      [
        "Try on the component open",
        async (page: Page) => {
          await page.getByRole("button", { name: `Try ${tag}`, exact: true }).click();
          await expect(page.locator("#workbench-title")).toBeFocused();
        },
      ],
      [
        "another address of the same state",
        async (page: Page) => {
          // The address as written for a link, or the short one when that is the address now.
          const entry = CATALOGUE.components.find((candidate) => candidate.tag === tag);
          if (entry === undefined) throw new Error(`no ${tag} in the catalogue`);
          const full = encodeState(startState(entry));
          await page.evaluate(
            ([short, long]) => {
              location.hash = location.hash === `#${long}` ? short : long;
            },
            [address, full] as const,
          );
        },
      ],
    ] as const) {
      test(`draws ${tag} as its example starts again, undoing what the visitor did in it, by ${way}`, async ({
        page,
      }) => {
        await recordPageMessages(page);
        const frame = await openSandbox(page, `/sandbox/#${address}`);
        await measured(page);
        const start = await visitorState(frame, tag);
        await act(frame);
        await expect.poll(() => visitorState(frame, tag)).not.toEqual(start);
        await frame.evaluate((name) => {
          Object.assign(document.querySelector(name) ?? {}, { drawnBefore: true });
        }, tag);
        const sent = (await pageMessages(frame)).length;
        await reopen(page);
        await expect.poll(() => visitorState(frame, tag)).toEqual(start);
        expect((await pageMessages(frame)).slice(sent)).toEqual(["render"]);
        expect(
          await frame.evaluate(
            (name) => "drawnBefore" in (document.querySelector(name) ?? {}),
            tag,
          ),
        ).toBe(false);
        await measured(page);
        expect(await visitorState(frame, tag)).toEqual(start);
      });
    }
  }

  // A new look is drawn on the element the visitor used, not on a new one (issue 86, 96-1).
  for (const { tag, address, act, readBack } of VISITOR_CHANGES) {
    test(`keeps what the visitor did in ${tag} through a change of the page's variation`, async ({
      page,
    }) => {
      await recordPageMessages(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      const frame = await openSandbox(page, `/sandbox/?idg-theme=aurora#${address}`);
      await measured(page);
      const start = await visitorState(frame, tag);
      const sentBefore = (await pageMessages(frame)).length;
      await act(frame);
      await expect.poll(() => visitorState(frame, tag)).not.toEqual(start);
      await readBackDrawn(page, frame, readBack, sentBefore);
      const done = await visitorState(frame, tag);
      await frame.evaluate((name) => {
        Object.assign(document.querySelector(name) ?? {}, { drawnBefore: true });
      }, tag);
      const sent = (await pageMessages(frame)).length;
      await page.evaluate(() => {
        document.documentElement.setAttribute("data-theme", "ember");
      });
      await expect.poll(async () => (await pageMessages(frame)).slice(sent)).toEqual(["render"]);
      await expect.poll(() => variationOf(frame)).toEqual(await variationOf(page));
      await measured(page);
      expect(await visitorState(frame, tag)).toEqual(done);
      expect(
        await frame.evaluate((name) => "drawnBefore" in (document.querySelector(name) ?? {}), tag),
      ).toBe(true);
    });
  }

  // Opening a state draws a new element and measures it from the most height, as what the visitor
  // did may have changed its height, even where the state opened differs from the one drawn only in
  // its text, which an edit would draw without measuring (issue 86, 96-2).
  test("measures the frame when a state is opened that differs only in its text", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const address = (text: string) =>
      `#v=1&component=idg-accordion-item&prop.heading=Returns&prop.open=true&slot=${text}`;
    const frame = await openSandbox(page, `/sandbox/${address("Short")}`);
    await measured(page);
    await page.evaluate(() => {
      const stage = document.querySelector(".sandbox-stage");
      const seen: boolean[] = [];
      Object.assign(window, { measuring: seen });
      if (stage === null) return;
      new MutationObserver(() => {
        seen.push(stage.classList.contains("is-measuring"));
      }).observe(stage, { attributes: true, attributeFilter: ["class"] });
    });
    await page.evaluate((next) => {
      location.hash = next;
    }, address("Other"));
    await expect.poll(() => drawn(frame)).toContain("Other");
    await measured(page);
    expect(
      await page.evaluate(() => (window as unknown as { measuring: boolean[] }).measuring),
    ).toContain(true);
  });

  // The element "Start again" removes is not the visitor's any more: what it fires as it goes (a
  // popover open as it is removed fires its close) is not logged (issue 86, 96-4).
  test("logs nothing that the element removed by Start again fires as it goes", async ({
    page,
  }) => {
    const frame = await openSandbox(page, "/sandbox/#component=idg-popover");
    await measured(page);
    await frame.locator("idg-popover [slot=trigger]").click();
    await expect(page.locator(".sandbox-log li")).toHaveText(["idgOpen null"]);
    const button = page.getByRole("button", { name: "Start again" });
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await measured(page);
    await page.waitForTimeout(300);
    await expect(page.locator(".sandbox-log li")).toHaveText(["idgOpen null"]);
  });

  // A dialog closed inside the preview has nothing there to open it again: its `open` control is
  // read back, so the control says it is closed and ticking it opens it (issue 86, 96-5).
  test("reads a dialog closed inside the preview back into its open control", async ({ page }) => {
    const frame = await openSandbox(
      page,
      "/sandbox/#v=1&component=idg-dialog&prop.heading=Discard&prop.open=true&slot=Lost",
    );
    await measured(page);
    await expect(control(page, "checkbox", "open")).toBeChecked();
    await frame.locator("idg-dialog").getByRole("button").first().press("Escape");
    await expect.poll(() => visitorState(frame, "idg-dialog")).toMatchObject({ dialog: false });
    await expect(control(page, "checkbox", "open")).not.toBeChecked();
    await expect.poll(() => page.evaluate(() => location.hash)).not.toContain("prop.open=true");
    await control(page, "checkbox", "open").check();
    await expect.poll(() => visitorState(frame, "idg-dialog")).toMatchObject({ dialog: true });
  });

  test("logs each event the component fires, its detail as text", async ({ page }) => {
    const frame = await openSandbox(page, "/sandbox/#component=idg-checkbox");
    await measured(page);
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

  test("keeps a link or a form in the preview from taking the frame off its page", async ({
    page,
  }) => {
    const frame = await openSandbox(
      page,
      "/sandbox/#v=1&component=idg-link&prop.href=https%3A%2F%2Fexample.com%2F&slot=Away",
    );
    await measured(page);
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
      draw: 1,
      fresh: false,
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
      // The first version, refused whole even with a state this version takes.
      { ...envelope, version: 1, variation, preview: { tag: "idg-badge", props: {}, slots: {} } },
      {
        ...envelope,
        variation,
        preview: { tag: "script", props: {}, slots: { "": ["alert(1)"] } },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "img", props: { onerror: "alert(1)" }, slots: {} },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: { onclick: "alert(1)" }, slots: {} },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: { href: "javascript:alert(1)" }, slots: {} },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: { variant: { toString: 1 } }, slots: {} },
      },
      {
        ...envelope,
        variation,
        preview: { tag: "idg-button", props: {}, slots: { "": ["x".repeat(2_000_000)] } },
      },
    ];
    await page.evaluate(
      ([messages, base]) => {
        const target = document.querySelector("iframe")?.contentWindow;
        for (const message of messages) target?.postMessage(message, "*");
        // Made here, so the property named __proto__ is the message's own and is posted as such.
        const polluting = JSON.parse(
          '{"tag":"idg-button","props":{"__proto__":{"polluted":1}},"slots":{}}',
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
      [
        {
          ...envelope,
          variation,
          preview: { tag: "idg-badge", props: {}, slots: { "": ["from myself"] } },
        },
      ],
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
          preview: { tag: "idg-badge", props: {}, slots: { "": ["<img src=x onerror=alert(1)>"] } },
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
    // In the frame: keep the draw of the page's last render, which a height report must name.
    await page.addInitScript(() => {
      if (window.parent === window) return;
      window.addEventListener("message", (event) => {
        const data = event.data as { type?: unknown; draw?: unknown };
        if (data.type === "render") Object.assign(window, { lastDraw: data.draw });
      });
    });
    const frame = await openSandbox(page, "/sandbox/#component=idg-checkbox");
    // Measured, so the frame has its height and a report naming its draw is refused for its height
    // alone.
    await measured(page);
    const envelope = { protocol: SANDBOX_PROTOCOL, version: SANDBOX_PROTOCOL_VERSION };
    const height = await page.locator(".sandbox-frame").getAttribute("height");
    const draw = await frame.evaluate(() => (window as unknown as { lastDraw: number }).lastDraw);
    const sized = { ...envelope, type: "size", viewport: Number(height), draw };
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
        { ...sized, height: 1e9 },
        { ...sized, height: "100" },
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
      // Each policy violation the page reports, as the page's own event gives it: once for the
      // policy in its header and once for the one it states in its markup, which both refuse.
      const seen = await watchPolicyViolations(page);
      const violations = () => [...seen];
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
      const refusedElsewhere = {
        directive: "frame-src",
        blocked: "https://example.com",
        document: `${origin}/sandbox/`,
      };
      await expect.poll(violations).toEqual([refusedElsewhere, refusedElsewhere]);
      // The two frames load at once, so their errors come in either order. The other origin is
      // refused by both of the page's policies; framing is refused by the header's alone, as a
      // policy stated in markup cannot carry frame-ancestors.
      const refusedHere =
        "Framing 'https://example.com/' violates the following Content Security Policy directive: \"frame-src 'self'\". The request has been blocked.\n";
      await expect
        .poll(() => [...errors].sort())
        .toEqual(
          [
            refusedHere,
            refusedHere,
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
      seen.length = 0;
      await page.goto("/identity/");
      await hydrated(page, "site-content-page");
      await page.evaluate(() => {
        const frame = document.createElement("iframe");
        frame.src = "/sandbox/frame/";
        document.body.append(frame);
      });
      const refusedFrame = {
        directive: "frame-src",
        blocked: `${origin}${FRAME_PATH}`,
        document: `${origin}/identity/`,
      };
      await expect.poll(violations).toEqual([refusedFrame, refusedFrame]);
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
        await measured(page);
        await frame.locator("idg-checkbox").click();
        await expect(page.locator(".sandbox-log li")).toHaveCount(1);
        await expectNoAxeViolations(page);
      });
    }
  }
});
