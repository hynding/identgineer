import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const PAGE = "/fixtures/forms.html";

// The two text controls pass the hints of the host to their native control. Their properties are
// strings, as the attributes are, so a framework that sets `el.spellcheck = "false"` is believed.
const CONTROLS = [
  { tag: "idg-input", native: "input" },
  { tag: "idg-textarea", native: "textarea" },
] as const;

async function mount(page: Page, tag: string, attributes: string): Promise<void> {
  await page.goto(PAGE);
  await expect(page.locator("idg-field:not(.hydrated), idg-input:not(.hydrated)")).toHaveCount(0);
  await page.evaluate(
    ([name, attrs]) => {
      const element = document.createElement(name as string);
      element.id = "subject";
      element.setAttribute("name", "subject");
      for (const pair of (attrs as string).split(" ").filter(Boolean)) {
        const [key = "", value = ""] = pair.split("=");
        element.setAttribute(key, value.replaceAll('"', ""));
      }
      document.body.append(element);
    },
    [tag, attributes],
  );
  await expect(page.locator(`#subject.hydrated`)).toHaveCount(1);
}

for (const { tag, native } of CONTROLS) {
  const control = (page: Page) => page.locator(`#subject ${native}`);

  test.describe(`${tag} hints`, () => {
    for (const value of ["false", "true"]) {
      test(`the attribute spellcheck="${value}" reaches the native control`, async ({ page }) => {
        await mount(page, tag, `spellcheck="${value}"`);
        await expect(control(page)).toHaveAttribute("spellcheck", value);
      });
    }

    test("an unset spellcheck leaves the attribute off, and removing it takes it off again", async ({
      page,
    }) => {
      await mount(page, tag, "");
      await expect(control(page)).not.toHaveAttribute("spellcheck", /.*/);
      await page.evaluate(() =>
        document.querySelector("#subject")?.setAttribute("spellcheck", "false"),
      );
      await expect(control(page)).toHaveAttribute("spellcheck", "false");
      await page.evaluate(() => document.querySelector("#subject")?.removeAttribute("spellcheck"));
      await expect(control(page)).not.toHaveAttribute("spellcheck", /.*/);
    });

    for (const value of ["false", "true"]) {
      test(`setting the property to the string "${value}" after load is believed`, async ({
        page,
      }) => {
        await mount(page, tag, "");
        await page.evaluate((text) => {
          (document.querySelector("#subject") as unknown as { spellcheck: string }).spellcheck =
            text;
        }, value);
        await expect(control(page)).toHaveAttribute("spellcheck", value);
        expect(
          await page.evaluate(
            () =>
              (document.querySelector("#subject") as unknown as { spellcheck: unknown }).spellcheck,
          ),
        ).toBe(value);
      });
    }

    test("autocapitalize reaches the native control as an attribute and as a property, and is off when unset", async ({
      page,
    }) => {
      await mount(page, tag, 'autocapitalize="words"');
      await expect(control(page)).toHaveAttribute("autocapitalize", "words");
      await page.evaluate(() => {
        (
          document.querySelector("#subject") as unknown as { autocapitalize: string }
        ).autocapitalize = "none";
      });
      await expect(control(page)).toHaveAttribute("autocapitalize", "none");
      await mount(page, tag, "");
      await expect(control(page)).not.toHaveAttribute("autocapitalize", /.*/);
    });
  });
}
