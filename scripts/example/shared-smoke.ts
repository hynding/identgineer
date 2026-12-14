import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { inlineCodeProblems, snapshotProblems } from "./inline-code.ts";
import type { FrameworkName } from "./frameworks.ts";
import { builtExample } from "./paths.ts";
import { FRAMEWORKS } from "./frameworks.ts";
import { policyFor } from "./static-server.ts";

// Every test also fails on anything the page reports as an error, including a violation of the
// policy it is served under.
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
          problems.push(`console ${message.type()}: ${message.text()}`);
        }
      });
      page.on("pageerror", (error) => {
        problems.push(`page error: ${error.message}`);
      });
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) => {
          console.error(`policy violation: ${event.violatedDirective} ${event.blockedURI}`);
        });
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export const TAGS = [
  "idg-alert",
  "idg-button",
  "idg-checkbox",
  "idg-dialog",
  "idg-field",
  "idg-input",
  "idg-radio",
  "idg-radio-group",
  "idg-select",
  "idg-textarea",
  "idg-toast-region",
];

// A row of the form is as wide as the page and its control is at the start of it, so a click is
// aimed at the start, where the box and its label are.
export const AT_START = { position: { x: 12, y: 12 } } as const;

export async function openPage(page: Page, name: FrameworkName): Promise<void> {
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toBe(
    policyFor(FRAMEWORKS[name].trustedTypePolicies),
  );
  await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
}

export function token(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(),
    name,
  );
}

/**
 * The checks the two examples share: they are the same page, so the same ids, and one body of tests
 * holds both wrappers to the same facts. What only one framework has is in its own spec.
 */
export function defineSharedSmoke(name: FrameworkName): void {
  const built = builtExample(name, process.env);
  const open = (page: Page) => openPage(page, name);

  test("the loaded document has no inline script, handler, style or URL outside its own origin", async ({
    page,
  }) => {
    await open(page);
    // The browser reports what its document holds; the rules are the ones the built file is held to.
    const snapshot = await page.evaluate(() => {
      // The contents of a <template> are inert and not in the document's own list of elements.
      const rootsOf = (root: ParentNode): Element[] =>
        Array.from(root.querySelectorAll("*")).flatMap((element) => [
          element,
          ...(element instanceof HTMLTemplateElement ? rootsOf(element.content) : []),
        ]);
      const elements = rootsOf(document);
      return {
        scripts: elements
          .filter((element) => element.localName === "script")
          .map((script) => ({ hasSrc: script.hasAttribute("src"), text: script.textContent })),
        elements: elements.map((element) => ({
          tag: element.localName,
          attributes: Array.from(element.attributes, ({ name, value }) => ({ name, value })),
        })),
      };
    });
    const found = snapshotProblems(snapshot, page.url());
    expect(found).toEqual([]);
  });

  test("every element the page uses is defined by the wrappers, and starts up", async ({
    page,
  }) => {
    await open(page);
    for (const tag of TAGS) {
      expect(await page.evaluate((name) => customElements.get(name) !== undefined, tag), tag).toBe(
        true,
      );
    }
    await expect(page.locator("idg-select.hydrated, idg-button.hydrated")).not.toHaveCount(0);
    await expect(
      page.locator(":is(idg-input, idg-textarea, idg-select):not(.hydrated)"),
    ).toHaveCount(0);
  });

  test("a typed event handler fires, and the value it reports comes back as a property", async ({
    page,
  }) => {
    await open(page);
    await page.locator("#name input").fill("Ada");
    await expect(page.locator("#greeting")).toHaveText("Hello, Ada");
    await expect(page.locator("#name")).toHaveJSProperty("value", "Ada");
    await page.locator("#message textarea").fill("Hi");
    await page.locator("#agree").click(AT_START);
    await expect(page.locator("#send button")).toBeEnabled();
    await page.locator("#agree").click(AT_START);
    await expect(page.locator("#send button")).toBeDisabled();
  });

  test("a boolean prop that is false is false on the element, not the attribute 'false'", async ({
    page,
  }) => {
    await open(page);
    const state = await page.evaluate(() => {
      const read = (selector: string, property: string) => {
        const element = document.querySelector(selector);
        return {
          value: element === null ? "missing" : (Reflect.get(element, property) as unknown),
          attribute: element?.hasAttribute(property),
        };
      };
      return {
        // dismissible defaults to true, so the attribute "false" would have kept it so.
        dismissible: read("#dialog", "dismissible"),
        disabled: read("#open-dialog", "disabled"),
        checked: read("#agree", "checked"),
      };
    });
    expect(state).toEqual({
      dismissible: { value: false, attribute: false },
      disabled: { value: false, attribute: false },
      checked: { value: false, attribute: false },
    });
  });

  test("spellcheck='false' turns spell checking off in the native control of a text control", async ({
    page,
  }) => {
    await open(page);
    for (const [host, native] of [
      ["#name", "input"],
      ["#message", "textarea"],
    ] as const) {
      await expect(page.locator(host)).toHaveJSProperty("spellcheck", "false");
      await expect(page.locator(`${host} ${native}`)).toHaveAttribute("spellcheck", "false");
      expect(
        await page.locator(`${host} ${native}`).evaluate((control) => {
          if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement)) {
            throw new Error("not a text control");
          }
          return control.spellcheck;
        }),
      ).toBe(false);
    }
  });

  test("each variation attribute is switched at run time, and its tokens follow", async ({
    page,
  }) => {
    await open(page);
    const axes = [
      { id: "theme", value: "ember", token: "--idg-color-accent" },
      { id: "design", value: "glass", token: "--idg-elevation-md" },
      { id: "layout", value: "bento", token: "--idg-layout-content-max" },
      { id: "ux", value: "compact", token: "--idg-density-control-height" },
    ] as const;
    for (const { id, value, token: name } of axes) {
      const before = await token(page, name);
      await page.locator(`#${id} select`).selectOption(value);
      await expect(page.locator("html")).toHaveAttribute(`data-${id}`, value);
      await expect.poll(() => token(page, name), { message: name }).not.toBe(before);
    }
  });

  test("a form is filled in, sent, answered by an alert and a toast", async ({ page }) => {
    await open(page);
    await page.locator("#name input").fill("Ada");
    await page.locator("#topic select").selectOption("bug");
    await page.locator("#message textarea").fill("It works");
    await page.locator("#plan idg-radio", { hasText: "team" }).click(AT_START);
    await page.locator("#agree").click(AT_START);
    await page.locator("#send").click();
    await expect(page.locator("#sent")).toContainText("Sent by Ada about a bug on the team plan.");
    await expect(page.locator("idg-toast")).toContainText("Thank you, Ada.");
  });

  test("form= names a form elsewhere on the page: the control is in its data and the button submits it", async ({
    page,
  }) => {
    await open(page);
    await page.locator("#email input").fill("ada@example.test");
    expect(
      await page.evaluate(() => {
        const form = document.querySelector("form#newsletter");
        return form instanceof HTMLFormElement ? Object.fromEntries(new FormData(form)) : null;
      }),
    ).toEqual({ email: "ada@example.test" });
    await expect(page.locator("#subscribe")).toHaveAttribute("form", "newsletter");
    await page.locator("#subscribe").click(AT_START);
    await expect(page.locator("#subscribed")).toHaveText("Subscribed: ada@example.test");
  });

  test("a dialog opens through a typed ref and reports why it closed", async ({ page }) => {
    await open(page);
    await page.locator("#open-dialog").click();
    await expect(page.locator("#dialog")).toHaveJSProperty("open", true);
    await page.keyboard.press("Escape");
    await expect(page.locator("#dialog")).toHaveJSProperty("open", true);
    await page.locator("#dialog idg-button", { hasText: "Done" }).click();
    await expect(page.locator("#dialog-result")).toHaveText("closed: form");
    await expect(page.locator("#dialog")).toHaveJSProperty("open", false);
  });

  test("a listener is removed when its component unmounts, and not before", async ({ page }) => {
    await open(page);
    const alert = await page.locator("#hint").elementHandle();
    await alert.evaluate((element) => element.dispatchEvent(new CustomEvent("idgDismiss")));
    await expect(page.locator("#dismissals")).toHaveText("Dismissals: 1");
    await page.locator("#hide-hint").click();
    await expect(page.locator("#hint")).toHaveCount(0);
    await alert.evaluate((element) => element.dispatchEvent(new CustomEvent("idgDismiss")));
    await page.waitForTimeout(100);
    await expect(page.locator("#dismissals")).toHaveText("Dismissals: 1");
  });

  test.describe("the built page", () => {
    const files = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)],
      );

    test("holds no eval, no new Function and no inline script", async () => {
      // The development build under dist/dev is a test page's, and is not the example.
      const scripts = files(built).filter(
        (file) => file.endsWith(".js") && !file.startsWith(join(built, "dev") + sep),
      );
      expect(scripts.length).toBeGreaterThan(0);
      for (const file of scripts) {
        const text = readFileSync(file, "utf8");
        expect(text, file).not.toMatch(/\beval\s*\(/);
        expect(text, file).not.toMatch(/new\s+Function\s*\(/);
      }
      const html = readFileSync(join(built, "index.html"), "utf8");
      expect(await inlineCodeProblems(html)).toEqual([]);
      expect(html).toContain(FRAMEWORKS[name].scriptSource);
    });
  });
}
