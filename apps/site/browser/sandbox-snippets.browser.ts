import type { Page } from "@playwright/test";
import { BUNDLES } from "@identgineer/components/bundles";
import { readDocsFile } from "../src/reference/docs-file";
import { sandboxCatalogue } from "../src/sandbox/catalogue-build";
import { FRAMEWORKS, FRAMEWORK_LABELS, SNIPPET_WRITERS } from "../src/sandbox/snippets";
import type { Framework } from "../src/sandbox/snippets";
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
  return SNIPPET_WRITERS[framework]({ ...startState(entry), props, slot }, entry).code;
}

/** Opens a component in the sandbox, with the settings of an address, and waits for its snippet. */
async function openComponent(page: Page, hash: string): Promise<void> {
  await openSandbox(page, `/sandbox/#v=1&component=${hash}`);
  await expect(page.locator(".sandbox-snippets")).toBeVisible();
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
      await openComponent(
        page,
        "idg-input&prop.label=" +
          "A+label+that+is+long+enough+to+need+a+line+of+its+own".replaceAll(" ", "+") +
          "&prop.placeholder=you%40example.com&prop.maxlength=80&prop.required=true",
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
            .evaluate((element) => {
              const { left, right } = element.getBoundingClientRect();
              return { left, right, window: document.documentElement.clientWidth };
            });
          const where = `${framework} at ${size}`;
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
        await tab(page, "vue").click();
        await page.getByRole("button", { name: "Copy snippet" }).click();
        await expect(page.locator(".sandbox-snippet-status")).toHaveText("Copied");
        await expectNoAxeViolations(page);
        await tab(page, "html").click();
      });
    }
  }
});
