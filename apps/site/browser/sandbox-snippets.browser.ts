import type { Page } from "@playwright/test";
import { BUNDLES } from "@identgineer/components/bundles";
import { REGISTRY } from "@identgineer/variations";
import { readDocsFile } from "../src/reference/docs-file";
import { sandboxCatalogue } from "../src/sandbox/catalogue-build";
import { SNIPPET_WRITERS } from "../src/sandbox/snippets";
import { FRAMEWORKS, FRAMEWORK_LABELS, type Framework } from "../src/sandbox/snippets/frameworks";
import { startState, type SandboxState } from "../src/sandbox/state";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { misfitsOf, settled } from "./misfits";
import { LAYOUTS, sidewaysScroll } from "./pages";
import { SANDBOX_SNIPPETS_TAG } from "./parts";
import { drawn, openSandbox } from "./sandbox-page";

// The sandbox's snippet panel and its accessibility notes: the tabs, the snippet following the
// controls, the copy button and its fallback, the visitor's choice of tab, the notes of every
// component, and the panel's fit and accessibility. The fixture fails any test on a console error,
// a policy violation or a page error.

const TAG = { tag: SANDBOX_SNIPPETS_TAG };
const CATALOGUE = sandboxCatalogue(readDocsFile(), BUNDLES);
const PREFERENCE = "idg-sandbox-snippet-framework";

function entryOf(tag: string) {
  const entry = CATALOGUE.components.find((candidate) => candidate.tag === tag);
  if (entry === undefined) throw new Error(`the catalogue has no ${tag}`);
  return entry;
}

function control(page: Page, role: "combobox" | "textbox" | "checkbox", name: string) {
  return page.locator(".sandbox-controls").getByRole(role, { name, exact: true });
}

function tab(page: Page, framework: Framework) {
  return page.getByRole("tab", { name: FRAMEWORK_LABELS[framework], exact: true });
}

/** The snippet of the tab that is open, as its text. */
async function shown(page: Page): Promise<string> {
  return (await page.getByRole("tabpanel").locator("code").textContent()) ?? "";
}

/** What the snippet writer of a framework writes for the state a page's address names. */
function written(framework: Framework, tag: string, props: SandboxState["props"], slot: string) {
  const entry = entryOf(tag);
  const slots: SandboxState["slots"] = slot === "" ? {} : { "": [slot] };
  return SNIPPET_WRITERS[framework]({ ...startState(entry), props, slots }, entry, CATALOGUE).code;
}

/** Opens a component in the sandbox, with the settings of an address, and waits for its snippet. */
async function openComponent(page: Page, hash: string): Promise<void> {
  await openSandbox(page, `/sandbox/#v=1&component=${hash}`);
  await reachSnippets(page);
}

/** Scrolls to the snippet panel, whose writers are fetched when it nears the window, and waits for them. */
async function reachSnippets(page: Page): Promise<void> {
  await page.locator(".sandbox-snippets").scrollIntoViewIfNeeded();
  await expect(page.getByRole("tablist", { name: "Framework" })).toBeVisible();
  await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
}

test.describe("the sandbox's snippets", () => {
  test(
    "show the open component's snippet in four tabs of HTML, React, Vue and Angular",
    TAG,
    async ({ page }) => {
      await openComponent(
        page,
        "idg-button&prop.variant=danger&slot=%3Cb%3EDelete%3C%2Fb%3E+%26+more",
      );
      await expect(page.getByRole("tablist", { name: "Framework" })).toBeVisible();
      await expect(page.getByRole("tab")).toHaveText(["HTML", "React", "Vue", "Angular"]);
      await expect(tab(page, "html")).toHaveAttribute("aria-selected", "true");
      await expect
        .poll(() => shown(page))
        .toBe('<idg-button variant="danger">&lt;b&gt;Delete&lt;/b&gt; &amp; more</idg-button>');
      await tab(page, "react").click();
      await expect
        .poll(() => shown(page))
        .toBe('<idg-button variant="danger">{"<b>Delete</b> & more"}</idg-button>');
      for (const framework of FRAMEWORKS) {
        await tab(page, framework).click();
        await expect(tab(page, framework)).toHaveAttribute("aria-selected", "true");
        await expect
          .poll(() => shown(page))
          .toBe(written(framework, "idg-button", { variant: "danger" }, "<b>Delete</b> & more"));
        // The panel is named by its tab through element reflection, which Playwright's own name
        // computation does not follow across the shadow root, so the relation itself is read.
        expect(
          await page
            .getByRole("tabpanel")
            .evaluate((panel) => panel.ariaLabelledByElements?.[0]?.textContent),
        ).toBe(FRAMEWORK_LABELS[framework]);
      }
    },
  );

  test(
    "tell that React, Vue and Angular use the custom element directly",
    TAG,
    async ({ page }) => {
      await openComponent(page, "idg-button");
      await expect(page.locator(".sandbox-snippets > .sandbox-note")).toHaveText(
        "The React, Vue and Angular snippets use the custom element directly: wrapper packages for them are planned.",
      );
    },
  );

  test(
    "change tab with the arrow keys, Home and End, as the tabs pattern has it",
    TAG,
    async ({ page }) => {
      await openComponent(page, "idg-button");
      await tab(page, "html").focus();
      await page.keyboard.press("ArrowRight");
      await expect(tab(page, "react")).toBeFocused();
      await expect(tab(page, "react")).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("End");
      await expect(tab(page, "angular")).toBeFocused();
      await expect(tab(page, "angular")).toHaveAttribute("aria-selected", "true");
      await expect.poll(() => shown(page)).toContain("CUSTOM_ELEMENTS_SCHEMA");
      await page.keyboard.press("ArrowLeft");
      await expect(tab(page, "vue")).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Home");
      await expect(tab(page, "html")).toHaveAttribute("aria-selected", "true");
      await expect.poll(() => shown(page)).toBe("<idg-button></idg-button>");
    },
  );

  test(
    "follow each control's edit, in the tab that is open, without the page moving",
    TAG,
    async ({ page }) => {
      // A window tall enough for the whole page, so that no action of the test scrolls it: any
      // movement seen is the page's own.
      await page.setViewportSize({ width: 1280, height: 6000 });
      await openComponent(page, "idg-button");
      await tab(page, "vue").click();
      const before = await page.evaluate(() => ({
        y: window.scrollY,
        snippets: document.querySelector(".sandbox-snippets")?.getBoundingClientRect().top,
      }));
      await page.getByRole("textbox", { name: "Default slot", exact: true }).fill("Save");
      await expect.poll(() => shown(page)).toContain(">Save</idg-button>");
      await control(page, "checkbox", "disabled").check();
      await expect
        .poll(() => shown(page))
        .toBe(written("vue", "idg-button", { disabled: true }, "Save"));
      await control(page, "combobox", "variant").selectOption({ label: "danger" });
      await expect
        .poll(() => shown(page))
        .toBe(written("vue", "idg-button", { disabled: true, variant: "danger" }, "Save"));
      const after = await page.evaluate(() => ({
        y: window.scrollY,
        snippets: document.querySelector(".sandbox-snippets")?.getBoundingClientRect().top,
      }));
      expect(after).toEqual(before);
      // The tab stayed where the visitor had put it through all of it.
      await expect(tab(page, "vue")).toHaveAttribute("aria-selected", "true");
    },
  );

  test("copy the snippet that is shown, and say so", TAG, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openComponent(page, "idg-button&prop.variant=danger&slot=Delete");
    await tab(page, "angular").click();
    await expect.poll(() => shown(page)).toContain("CUSTOM_ELEMENTS_SCHEMA");
    const code = await shown(page);
    await page.getByRole("button", { name: "Copy snippet" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Copied" })).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
    expect(code).toBe(written("angular", "idg-button", { variant: "danger" }, "Delete"));
  });

  test(
    "announce every copy, also a second one while the first is still said",
    TAG,
    async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await openComponent(page, "idg-button&slot=Delete");
      // A live region speaks what is added to it: the same words set again are not new to it, so each
      // copy has to put a new node in the region.
      await page.evaluate(() => {
        const region = document.querySelector(".sandbox-snippet-status");
        const added: string[] = [];
        new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) added.push(node.textContent ?? "");
          }
        }).observe(region as Node, { childList: true, subtree: true, characterData: true });
        Object.assign(window, { announced: added });
      });
      const announced = () =>
        page.evaluate(() => (window as unknown as { announced: string[] }).announced);
      const copy = page.getByRole("button", { name: "Copy snippet" });
      await copy.click();
      await expect
        .poll(async () => (await announced()).filter((text) => text === "Copied").length)
        .toBe(1);
      await copy.click();
      await expect
        .poll(async () => (await announced()).filter((text) => text === "Copied").length)
        .toBe(2);
      await expect(page.locator(".sandbox-snippet-status")).toHaveText("Copied");
    },
  );

  test(
    "select the snippet and say to copy it by hand where the clipboard is missing",
    TAG,
    async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      });
      await openComponent(page, "idg-button&slot=Delete");
      await page.getByRole("button", { name: "Copy snippet" }).click();
      await expect(page.locator(".sandbox-snippet-status")).toHaveText(
        "Copying is not available here, so the snippet is selected: copy it by hand.",
      );
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
        "<idg-button>Delete</idg-button>",
      );
    },
  );

  test("do the same where the clipboard refuses", TAG, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: () => Promise.reject(new DOMException("no", "NotAllowedError")) },
        configurable: true,
      });
    });
    await openComponent(page, "idg-button&slot=Delete");
    await tab(page, "react").click();
    await page.getByRole("button", { name: "Copy snippet" }).click();
    await expect(page.locator(".sandbox-snippet-status")).toHaveText(
      "Copying is not available here, so the snippet is selected: copy it by hand.",
    );
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      "<idg-button>Delete</idg-button>",
    );
  });

  test("keep the visitor's tab in their browser and not in the address", TAG, async ({ page }) => {
    await openComponent(page, "idg-button");
    const address = page.url();
    await tab(page, "vue").click();
    await expect(tab(page, "vue")).toHaveAttribute("aria-selected", "true");
    expect(page.url()).toBe(address);
    expect(await page.evaluate((key) => localStorage.getItem(key), PREFERENCE)).toBe("vue");
    await page.reload();
    await expect(tab(page, "vue")).toHaveAttribute("aria-selected", "true");
    // Another component, the same tab.
    await openComponent(page, "idg-input");
    await expect(tab(page, "vue")).toHaveAttribute("aria-selected", "true");
  });

  test(
    "draw the visitor's tab from the panel's first render, never the first tab before it",
    TAG,
    async ({ page }) => {
      await page.addInitScript((key) => {
        // The page's own frame only: a sandboxed frame of the page cannot reach the storage.
        if (window !== window.top) return;
        localStorage.setItem(key, "vue");
        // Every tab that is ever said to be selected, in order, from the start of the page.
        const said: string[] = [];
        (window as unknown as { selectedTabs: string[] }).selectedTabs = said;
        new MutationObserver((records) => {
          for (const record of records) {
            const target = record.target as Element;
            if (target.localName === "idg-tab" && target.getAttribute("aria-selected") === "true") {
              said.push(target.getAttribute("value") ?? "");
            }
          }
        }).observe(document, {
          subtree: true,
          attributes: true,
          attributeFilter: ["aria-selected"],
        });
      }, PREFERENCE);
      await openComponent(page, "idg-button");
      await expect(tab(page, "vue")).toHaveAttribute("aria-selected", "true");
      expect(
        await page.evaluate(() => (window as unknown as { selectedTabs: string[] }).selectedTabs),
      ).toEqual(["vue"]);
    },
  );

  test("work where the browser's storage is blocked", TAG, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
        configurable: true,
      });
    });
    await openComponent(page, "idg-button");
    await expect(tab(page, "html")).toHaveAttribute("aria-selected", "true");
    await tab(page, "angular").click();
    await expect(tab(page, "angular")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => shown(page)).toContain("CUSTOM_ELEMENTS_SCHEMA");
  });

  test("show markup, quotes and braces as text, and run none of it", TAG, async ({ page }) => {
    const hostile = `<img src=x onerror="document.title='run'"><script>document.title='run'</script> "q" 'q' {{ 7 * 7 }} \${1+1} @if`;
    await openComponent(page, "idg-button");
    await page.getByRole("textbox", { name: "Default slot", exact: true }).fill(hostile);
    for (const framework of FRAMEWORKS) {
      await tab(page, framework).click();
      await expect.poll(() => shown(page)).toBe(written(framework, "idg-button", {}, hostile));
      await expect(page.locator(".sandbox-snippets img, .sandbox-snippets script")).toHaveCount(0);
      await expect(page.getByRole("tabpanel").locator("code *")).toHaveCount(0);
    }
    expect(await page.title()).not.toBe("run");
    await page.getByRole("button", { name: "Copy snippet" }).click();
  });

  test(
    "fit a phone's width, with a long snippet scrolling inside its own box",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 900 });
      const placeholder =
        "A placeholder long enough to need more than the width of a phone as one line";
      await openComponent(
        page,
        `idg-input&prop.placeholder=${placeholder.replaceAll(" ", "+")}&prop.maxlength=80&prop.required=true`,
      );
      for (const size of ["100%", "200%"]) {
        await page.evaluate((fontSize) => {
          document.documentElement.style.fontSize = fontSize;
        }, size);
        await settled(page);
        for (const framework of FRAMEWORKS) {
          await tab(page, framework).click();
          await settled(page);
          const box = await page
            .locator(".sandbox-snippets .sandbox-snippet:visible")
            .evaluate((element, placeholderText) => {
              const { left, right } = element.getBoundingClientRect();
              return {
                left,
                right,
                window: document.documentElement.clientWidth,
                scrolls: element.scrollWidth > element.clientWidth,
                // The line is the placeholder's, so it is in every framework's snippet.
                written: element.textContent.includes(placeholderText),
              };
            }, placeholder);
          const where = `${framework} at ${size}`;
          expect(box.written, where).toBe(true);
          expect(box.scrolls, `${where}: the long line scrolls inside its block`).toBe(true);
          expect(box.left, where).toBeGreaterThanOrEqual(0);
          expect(box.right, where).toBeLessThanOrEqual(box.window);
          if (size === "100%") expect(await sidewaysScroll(page), where).toBeLessThanOrEqual(0);
          const { brokenWords, cut, spilled, overlapping } = await misfitsOf(
            page,
            ".sandbox-snippets",
          );
          // With the text doubled a note's longest name, such as addEventListener, no longer fits a
          // line of a phone, and breaks where it has to, as the sandbox's own sweep allows too.
          expect(
            { brokenWords: size === "100%" ? brokenWords : [], cut, spilled, overlapping },
            where,
          ).toEqual({
            brokenWords: [],
            cut: [],
            spilled: [],
            overlapping: [],
          });
        }
      }
    },
  );
});

/** The scripts the page has fetched so far. */
function scriptsFetched(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((entry) => new URL(entry.name).pathname)
      .filter((path) => path.endsWith(".js")),
  );
}

test.describe("the sandbox's snippet panel, whose writers are fetched when it is near", () => {
  // A window short enough, and a component with enough controls, that the panel is far below it.
  const FAR = { width: 375, height: 300 };
  const FAR_HASH = "idg-input";

  async function openFar(page: Page): Promise<void> {
    await page.setViewportSize(FAR);
    await openSandbox(page, `/sandbox/#v=1&component=${FAR_HASH}`);
    await expect(page.getByRole("heading", { name: "Snippets", exact: true })).toBeAttached();
    const far = await page
      .locator(".sandbox-snippets")
      .evaluate((element) => element.getBoundingClientRect().top - window.innerHeight);
    // The test is about a panel that is not near: where the page is shorter, it says so.
    expect(far, "the panel is further below the window than its margin").toBeGreaterThan(1200);
  }

  test(
    "is drawn with labels for its tabs, but without tabs, a snippet or its writers, while it is far below the window",
    TAG,
    async ({ page }) => {
      await openFar(page);
      await expect(page.locator(".skeleton-tab")).toHaveText(["HTML", "React", "Vue", "Angular"]);
      await expect(page.getByRole("tablist")).toHaveCount(0);
      await expect(page.locator(".sandbox-snippets code")).toHaveCount(0);
      // The heading and the note are there, with a way for a visitor to ask for the snippets, and
      // the copy button says why it is not yet to be used.
      await expect(page.getByRole("heading", { name: "Snippets", exact: true })).toBeAttached();
      await expect(page.locator(".sandbox-snippets > .sandbox-note")).toBeAttached();
      await expect(page.getByRole("button", { name: "Show snippets" })).toBeAttached();
      await expect(page.getByRole("button", { name: "Copy snippet" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Copy snippet" })).toHaveAccessibleDescription(
        "Available once the snippets are shown.",
      );
    },
  );

  test(
    "fetches the writers, and shows the snippet, once the visitor scrolls near it",
    TAG,
    async ({ page }) => {
      await openFar(page);
      const before = await scriptsFetched(page);
      await page.getByRole("heading", { name: "Snippets", exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      await expect(page.getByRole("button", { name: "Show snippets" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Copy snippet" })).toBeEnabled();
      expect((await scriptsFetched(page)).length).toBeGreaterThan(before.length);
      await expect.poll(() => shown(page)).toContain("<idg-input></idg-input>");
    },
  );

  test(
    "shifts nothing in view while the visitor scrolls down through where it mounts",
    TAG,
    async ({ page }) => {
      await page.addInitScript(() => {
        const shifts: number[] = [];
        Object.assign(window, { shifts });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
            if (!shift.hadRecentInput) shifts.push(shift.value);
          }
        }).observe({ type: "layout-shift", buffered: true });
      });
      await openFar(page);
      await settled(page);
      // Only what the page does as it is read counts: what it did as it loaded is the page's own.
      await page.evaluate(() => {
        (window as unknown as { shifts: number[] }).shifts.length = 0;
      });
      await page.mouse.move(100, 100);
      for (let step = 0; step < 40; step += 1) {
        await page.mouse.wheel(0, 150);
        await page.waitForTimeout(40);
      }
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      const shifts = await page.evaluate(() =>
        (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0),
      );
      expect(shifts).toBe(0);
    },
  );

  test(
    "holds the page as it is, with the stand-in alone in view, while the panel's scripts are on their way",
    TAG,
    async ({ page }) => {
      await openFar(page);
      await settled(page);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/build/*.entry.js", async (route) => {
        await held;
        await route.continue();
      });
      const measure = () =>
        page.evaluate(() => {
          const stack = document.querySelector(".sandbox-snippets-stack");
          return {
            page: document.documentElement.scrollHeight,
            stack: stack?.getBoundingClientRect().height,
            standIn: document.querySelectorAll(".sandbox-snippets-standin").length,
          };
        });
      const before = await measure();
      await page.getByRole("button", { name: "Show snippets" }).click();
      // The panel's element is in the page and its scripts are not: it takes no room, and the
      // stand-in stays.
      await expect(page.locator("site-sandbox-snippets")).toBeAttached();
      await expect(page.locator("site-sandbox-snippets.hydrated")).toHaveCount(0);
      await page.waitForTimeout(150);
      expect(await measure()).toEqual(before);
      release();
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      await expect(page.locator(".sandbox-snippets-standin")).toHaveCount(0);
    },
  );

  // The visitor may be in the stand-in when the panel takes its place: the scripts are slow, and
  // they tab to the button or the region. The page must not drop them on the body.
  async function mountWhileHeld(page: Page, focus: () => Promise<void>): Promise<() => void> {
    await openFar(page);
    await settled(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/build/*.entry.js", async (route) => {
      await held;
      await route.continue();
    });
    await page.getByRole("heading", { name: "Snippets", exact: true }).scrollIntoViewIfNeeded();
    await expect(page.locator("site-sandbox-snippets")).toBeAttached();
    await focus();
    return release;
  }

  test(
    "moves the focus of a visitor on the Show snippets button to the open tab when the panel takes its place",
    TAG,
    async ({ page }) => {
      const release = await mountWhileHeld(page, () =>
        page.getByRole("button", { name: "Show snippets" }).focus(),
      );
      release();
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      await expect(page.locator(".sandbox-snippets-standin")).toHaveCount(0);
      await expect(page.getByRole("tab", { selected: true })).toBeFocused();
    },
  );

  test(
    "moves the focus of a visitor on the stand-in's region to the snippet's region when the panel takes its place",
    TAG,
    async ({ page }) => {
      const release = await mountWhileHeld(page, () =>
        page.locator(".sandbox-snippets-standin .sandbox-snippet-scroll").focus(),
      );
      release();
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      await expect(page.locator(".sandbox-snippets-standin")).toHaveCount(0);
      await expect(
        page.locator("idg-tab-panel:not([hidden]) .sandbox-snippet-scroll"),
      ).toBeFocused();
    },
  );

  test(
    "leaves the focus where it is when the visitor is elsewhere as the panel takes its place",
    TAG,
    async ({ page }) => {
      const link = page.getByRole("link", { name: /skip/i }).first();
      const release = await mountWhileHeld(page, () => link.focus());
      await expect(link).toBeFocused();
      release();
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      await expect(page.locator(".sandbox-snippets-standin")).toHaveCount(0);
      await expect(link).toBeFocused();
    },
  );

  // Mounting the panel moves nothing outside it, at every width, component, tab and text size: the
  // panel's block size does not depend on what it holds, and is the placeholder's.
  for (const width of [320, 768, 1920]) {
    for (const hash of ["idg-button&slot=Save", "idg-input", "idg-dialog"]) {
      for (const textSize of ["100%", "200%"]) {
        test(
          `keeps the page where it was: ${hash} at ${String(width)}px, text ${textSize}`,
          TAG,
          async ({ page }) => {
            await page.setViewportSize({ width, height: 300 });
            await openSandbox(page, `/sandbox/#v=1&component=${hash}`);
            await page.evaluate((fontSize) => {
              document.documentElement.style.fontSize = fontSize;
            }, textSize);
            await settled(page);
            const height = () =>
              page.evaluate(() => ({
                page: document.documentElement.scrollHeight,
                section: document.querySelector(".sandbox-snippets")?.getBoundingClientRect()
                  .height,
              }));
            await expect(page.getByRole("button", { name: "Show snippets" })).toBeAttached();
            const placeholder = await height();
            await page.getByRole("button", { name: "Show snippets" }).click();
            await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
            for (const framework of FRAMEWORKS) {
              await tab(page, framework).click();
              await settled(page);
              expect(await height(), framework).toEqual(placeholder);
            }
          },
        );
      }
    }
  }

  // A page reloaded with the panel in view mounts it there; the rest of what the page does as it
  // loads is its own, so the mount is the moment the test chooses, once the page has settled.
  for (const [width, hash] of [
    [320, "idg-dialog"],
    [768, "idg-input"],
    [1920, "idg-button&slot=Save"],
  ] as const) {
    test(
      `shifts nothing where the panel mounts in view: ${hash} at ${String(width)}px`,
      TAG,
      async ({ page }) => {
        await observerSeesNothingUntilToldTo(page);
        await page.addInitScript(() => {
          const shifts: { value: number; at: number }[] = [];
          Object.assign(window, { shifts });
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              shifts.push({
                value: (entry as PerformanceEntry & { value: number }).value,
                at: entry.startTime,
              });
            }
          }).observe({ type: "layout-shift", buffered: true });
        });
        await page.setViewportSize({ width, height: 800 });
        await openSandbox(page, `/sandbox/#v=1&component=${hash}`);
        await page.locator(".sandbox-snippets").scrollIntoViewIfNeeded();
        await settled(page);
        await expect(page.getByRole("button", { name: "Show snippets" })).toBeInViewport();
        const mountedAt = await page.evaluate(() => {
          const at = performance.now();
          (window as unknown as { fireNear: () => void }).fireNear();
          return at;
        });
        await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
        await settled(page);
        const added = await page.evaluate((from) => {
          const shifts = (window as unknown as { shifts: { value: number; at: number }[] }).shifts;
          return shifts
            .filter((shift) => shift.at >= from)
            .reduce((sum, shift) => sum + shift.value, 0);
        }, mountedAt);
        expect(added).toBe(0);
      },
    );
  }

  /** An observer that sees nothing until the test says the placeholder is near: `fireNear()`. */
  async function observerSeesNothingUntilToldTo(page: Page): Promise<void> {
    await page.addInitScript(() => {
      class Observer {
        private readonly report: IntersectionObserverCallback;
        constructor(report: IntersectionObserverCallback) {
          this.report = report;
        }
        observe(target: Element) {
          Object.assign(window, {
            fireNear: () => {
              this.report(
                [{ isIntersecting: true, target } as IntersectionObserverEntry],
                this as unknown as IntersectionObserver,
              );
            },
          });
        }
        disconnect() {
          return undefined;
        }
        unobserve() {
          return undefined;
        }
        takeRecords() {
          return [];
        }
      }
      Object.assign(window, { IntersectionObserver: Observer });
    });
  }

  test(
    "is mounted by the button, and the open tab has the focus: by Enter on it",
    TAG,
    async ({ page }) => {
      await observerSeesNothingUntilToldTo(page);
      await openFar(page);
      await page.getByRole("button", { name: "Show snippets" }).focus();
      await page.keyboard.press("Enter");
      await expect(tab(page, "html")).toBeFocused();
      await expect(tab(page, "html")).toHaveAttribute("aria-selected", "true");
    },
  );

  test(
    "is mounted by a click that does not focus the button, and the open tab has the focus",
    TAG,
    async ({ page }) => {
      await observerSeesNothingUntilToldTo(page);
      await openFar(page);
      // A click in a browser that does not focus a button on a click leaves the focus where it was.
      await page.getByRole("button", { name: "Show snippets" }).evaluate((button) => {
        if (button instanceof HTMLElement) button.click();
      });
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      await expect(tab(page, "html")).toBeFocused();
    },
  );

  test(
    "is mounted by the observer, and the open tab has the focus where the button had it",
    TAG,
    async ({ page }) => {
      await observerSeesNothingUntilToldTo(page);
      await openFar(page);
      await page.getByRole("button", { name: "Show snippets" }).focus();
      await page.evaluate(() => {
        (window as unknown as { fireNear: () => void }).fireNear();
      });
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      await expect(tab(page, "html")).toBeFocused();
    },
  );

  test(
    "is mounted by the observer without taking the focus from where it was",
    TAG,
    async ({ page }) => {
      await observerSeesNothingUntilToldTo(page);
      await openFar(page);
      await page.evaluate(() => {
        (window as unknown as { fireNear: () => void }).fireNear();
      });
      await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
      // Given time to move it, were it going to.
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    },
  );

  test("is mounted at once where the browser cannot tell what is near", TAG, async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, "IntersectionObserver");
    });
    await page.setViewportSize(FAR);
    await openSandbox(page, `/sandbox/#v=1&component=${FAR_HASH}`);
    await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
    await expect(page.getByRole("button", { name: "Show snippets" })).toHaveCount(0);
  });
});

// The snippet's box has a block size it never loses to the tabs or the Copy row, in any design, layout,
// UX mode and text size: the least is 12rem of the root's font size.
const DESIGNS = REGISTRY.design.variations.map((variation) => variation.id);
const UX_MODES = REGISTRY.ux.variations.map((variation) => variation.id);
const BOX_FLOOR_REM = 12;

test.describe("the sandbox's snippet box, in every design and UX mode", () => {
  for (const width of [320, 390, 768, 1920]) {
    for (const textSize of ["100%", "200%"]) {
      test(
        `is visible, scrolls to its last line and overlaps nothing at ${String(width)}px, text ${textSize}`,
        TAG,
        async ({ page }) => {
          test.setTimeout(240_000);
          await page.setViewportSize({ width, height: 900 });
          // Twenty list items, more than the box holds at any width or text size, so that it scrolls.
          const items = Array.from({ length: 20 }, (_, index) => [
            "li",
            `Item ${String(index + 1)}`,
          ]);
          await openComponent(
            page,
            `idg-card&content=${encodeURIComponent(JSON.stringify([["ul", ...items]]))}`,
          );
          await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
          await tab(page, "angular").click();
          await page.evaluate((fontSize) => {
            document.documentElement.style.fontSize = fontSize;
          }, textSize);
          const problems: string[] = [];
          for (const [designIndex, design] of DESIGNS.entries()) {
            for (const [uxIndex, ux] of UX_MODES.entries()) {
              // The top bar for every pair, and the layouts in turn, which give the panel other widths.
              for (const layout of [
                "top-bar",
                LAYOUTS[(designIndex + uxIndex) % LAYOUTS.length] ?? "top-bar",
              ]) {
                await page.evaluate(
                  ([nextDesign, nextLayout, nextUx]) => {
                    const root = document.documentElement;
                    root.dataset.design = nextDesign;
                    root.dataset.layout = nextLayout;
                    root.dataset.ux = nextUx;
                  },
                  [design, layout, ux] as const,
                );
                await settled(page);
                await page.waitForTimeout(60);
                const found = await page.evaluate((floorRem) => {
                  const rect = (element: Element | null | undefined) =>
                    element?.getBoundingClientRect();
                  const panel = document.querySelector("idg-tab-panel:not([hidden])");
                  const box = panel?.querySelector(".sandbox-snippet-scroll");
                  const tabs = document.querySelector(".sandbox-snippets idg-tabs");
                  const list = tabs?.shadowRoot?.querySelector('[role="tablist"]');
                  const actions = document.querySelector(".sandbox-snippet-actions");
                  const boxRect = rect(box);
                  if (box === null || box === undefined || boxRect === undefined) return ["no box"];
                  const out: string[] = [];
                  const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
                  if (boxRect.height < floorRem * rootSize - 0.5) {
                    out.push(
                      `box ${String(Math.round(boxRect.height))}px, less than ${String(floorRem)}rem`,
                    );
                  }
                  const apart = (name: string, other: Element | null | undefined) => {
                    const near = rect(other);
                    if (near === undefined) return;
                    const across =
                      Math.min(boxRect.right, near.right) - Math.max(boxRect.left, near.left);
                    const down =
                      Math.min(boxRect.bottom, near.bottom) - Math.max(boxRect.top, near.top);
                    if (across > 0.5 && down > 0.5) out.push(`the box overlaps the ${name}`);
                  };
                  apart("tab list", list);
                  apart("copy row", actions);
                  // Its last line is reachable: scrolled to the end, the end of what it holds is in it.
                  if (box.scrollHeight <= box.clientHeight + 1)
                    out.push("the box holds nothing to scroll");
                  // A visitor scrolls it with the keys and the wheel, which a box clipped to
                  // `hidden` would not allow, however a script may scroll it.
                  if (!["auto", "scroll"].includes(getComputedStyle(box).overflowY)) {
                    out.push("a visitor cannot scroll the box");
                  }
                  box.scrollTop = box.scrollHeight;
                  const last = box.lastElementChild;
                  const lastRect = rect(last);
                  if (lastRect !== undefined && lastRect.bottom > boxRect.bottom + 1) {
                    out.push("the last line is not reachable");
                  }
                  return out;
                }, BOX_FLOOR_REM);
                if (found.length > 0)
                  problems.push(`${design} ${layout} ${ux}: ${found.join("; ")}`);
              }
            }
          }
          expect(problems).toEqual([]);
        },
      );
    }
  }
});

// What stands in for the tabs until they mount has the list's height and the box and the Copy row
// their places, in every design, layout, UX mode and text size, so mounting moves nothing.
test.describe("the sandbox's snippet panel before and after it mounts", () => {
  for (const width of [320, 390, 768, 1920]) {
    for (const textSize of ["100%", "200%"]) {
      test(
        `holds the list, the box and the Copy row where they were at ${String(width)}px, text ${textSize}`,
        TAG,
        async ({ page }) => {
          test.setTimeout(240_000);
          await page.addInitScript(() => {
            Object.assign(window, {
              IntersectionObserver: class {
                observe() {
                  return undefined;
                }
                disconnect() {
                  return undefined;
                }
                unobserve() {
                  return undefined;
                }
                takeRecords() {
                  return [];
                }
              },
            });
          });
          await page.setViewportSize({ width, height: 900 });
          await openSandbox(page, "/sandbox/#v=1&component=idg-input&prop.required=true");
          await page.evaluate((fontSize) => {
            document.documentElement.style.fontSize = fontSize;
          }, textSize);
          const places = () =>
            page.evaluate(() => {
              // Where each stands in the section, so where the page is scrolled to does not count.
              const section = document.querySelector(".sandbox-snippets")?.getBoundingClientRect();
              const box = (element: Element | null | undefined) => {
                const rect = element?.getBoundingClientRect();
                return rect === undefined || section === undefined
                  ? "none"
                  : [rect.left - section.left, rect.top - section.top, rect.width, rect.height]
                      .map((value) => Math.round(value * 10) / 10)
                      .join(" ");
              };
              const real = document
                .querySelector(".sandbox-snippets idg-tabs")
                ?.shadowRoot?.querySelector('[role="tablist"]');
              return {
                list: box(real ?? document.querySelector(".skeleton-list")),
                // Each tab, the real one or what stands in for it, by its width as well as its height.
                tabs: Array.from(
                  document.querySelectorAll(
                    ".sandbox-snippets idg-tab, .sandbox-snippets .skeleton-tab",
                  ),
                )
                  .map((tab) => box(tab))
                  .join(" | "),
                box: box(document.querySelector(".sandbox-snippet-scroll")),
                actions: box(document.querySelector(".sandbox-snippet-actions")),
                section: box(document.querySelector(".sandbox-snippets")),
              };
            });
          const setters = (design: string, layout: string, ux: string) =>
            page.evaluate(
              ([nextDesign, nextLayout, nextUx]) => {
                const root = document.documentElement;
                root.dataset.design = nextDesign;
                root.dataset.layout = nextLayout;
                root.dataset.ux = nextUx;
              },
              [design, layout, ux] as const,
            );
          const combinations: [string, string, string][] = [];
          for (const [designIndex, design] of DESIGNS.entries()) {
            for (const [uxIndex, ux] of UX_MODES.entries()) {
              combinations.push([design, "top-bar", ux]);
              combinations.push([
                design,
                LAYOUTS[(designIndex + uxIndex) % LAYOUTS.length] ?? "top-bar",
                ux,
              ]);
            }
          }
          const before = new Map<string, Awaited<ReturnType<typeof places>>>();
          for (const [design, layout, ux] of combinations) {
            await setters(design, layout, ux);
            await settled(page);
            before.set(`${design} ${layout} ${ux}`, await places());
          }
          await page.getByRole("button", { name: "Show snippets" }).click();
          await expect(page.getByRole("tabpanel").locator("code")).toBeAttached();
          const moved: string[] = [];
          for (const [design, layout, ux] of combinations) {
            await setters(design, layout, ux);
            await settled(page);
            const key = `${design} ${layout} ${ux}`;
            const after = await places();
            const was = before.get(key);
            if (JSON.stringify(was) !== JSON.stringify(after)) {
              moved.push(`${key}: ${JSON.stringify(was)} became ${JSON.stringify(after)}`);
            }
          }
          expect(moved).toEqual([]);
        },
      );
    }
  }
});

test.describe("the sandbox's accessibility notes", () => {
  test("are those of the component's source for every component", TAG, async ({ page }) => {
    test.setTimeout(120_000);
    await openComponent(page, "idg-button");
    const problems: string[] = [];
    for (const entry of CATALOGUE.components) {
      await page.evaluate((hash) => {
        location.hash = hash;
      }, `v=1&component=${entry.tag}`);
      const notes = entry.accessibility;
      if (notes === undefined) {
        problems.push(`${entry.tag}: the catalogue has no notes`);
        continue;
      }
      const expected = [notes.role, notes.keyboard, notes.name, notes.author].map((text) =>
        text.replaceAll("`", ""),
      );
      try {
        await expect(page.locator(".sandbox-accessibility dd")).toHaveText(expected, {
          timeout: 5_000,
        });
      } catch {
        problems.push(`${entry.tag}: the notes shown are not its own`);
      }
    }
    expect(problems).toEqual([]);
    await expect(page.locator(".sandbox-accessibility dt")).toHaveText([
      "Role and semantics",
      "Keyboard",
      "Name",
      "What you supply",
    ]);
  });
});

test.describe("the sandbox's snippets and notes, for accessibility", () => {
  for (const layout of LAYOUTS) {
    for (const scheme of ["light", "dark"] as const) {
      test(`pass axe in ${layout}, ${scheme}`, TAG, async ({ page, context }) => {
        test.setTimeout(60_000);
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const frame = await openSandbox(
          page,
          `/sandbox/?idg-layout=${layout}&idg-scheme=${scheme}#component=idg-checkbox`,
        );
        await expect.poll(() => drawn(frame)).toContain("<idg-checkbox");
        await reachSnippets(page);
        await tab(page, "vue").click();
        await page.getByRole("button", { name: "Copy snippet" }).click();
        await expect(page.locator(".sandbox-snippet-status")).toHaveText("Copied");
        await expectNoAxeViolations(page);
        await tab(page, "html").click();
      });
    }
  }
});
