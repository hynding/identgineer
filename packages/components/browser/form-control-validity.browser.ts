import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// A control that is disabled or read-only is barred from constraint validation: it renders with no
// error (the fixture fails the test on any console error or uncaught exception, which setValidity
// threw before with a flag and no message) and reports valid, whatever it holds. No longer barred,
// it is invalid again: empty and required, or holding a value its type refuses.

/** Each form control, invalid as it is set when not barred, and what bars it (`readonly` or not). */
const CASES = [
  { tag: "idg-input", set: { required: "" }, why: "required and empty", readonly: true },
  { tag: "idg-input", set: { type: "email", value: "ab" }, why: "not an address", readonly: true },
  { tag: "idg-textarea", set: { required: "" }, why: "required and empty", readonly: true },
  { tag: "idg-checkbox", set: { required: "" }, why: "required and unchecked", readonly: false },
  { tag: "idg-switch", set: { required: "" }, why: "required and off", readonly: false },
] as const;

async function open(page: Page): Promise<void> {
  await page.goto("/fixtures/forms.html");
  await expect(page.locator("idg-input:not(.hydrated)")).toHaveCount(0);
}

/** Adds a form with one control, set as given and barred by the attribute, once it has rendered. */
function build(
  page: Page,
  tag: string,
  set: Readonly<Record<string, string>>,
  bar: "disabled" | "readonly",
) {
  return page.evaluate(
    async ([tag, set, bar]) => {
      const form = document.createElement("form");
      form.id = "probe";
      const control = document.createElement(tag);
      control.id = "probe-control";
      control.setAttribute("name", "probe");
      control.setAttribute("label", "Probe");
      for (const [name, value] of Object.entries(set)) control.setAttribute(name, value);
      control.setAttribute(bar, "");
      form.append(control);
      document.body.append(form);
      await customElements.whenDefined(tag);
      await (control as HTMLElement & { componentOnReady(): Promise<unknown> }).componentOnReady();
    },
    [tag, set, bar] as const,
  );
}

/** What the control and its form say of its validity, a moment after the last change. */
function validity(page: Page) {
  return page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 100)));
    const control = document.getElementById("probe-control") as HTMLElement & {
      checkValidity(): Promise<boolean>;
    };
    const form = document.getElementById("probe") as HTMLFormElement;
    return {
      checks: await control.checkValidity(),
      invalid: control.matches(":invalid"),
      formValid: form.checkValidity(),
    };
  });
}

const BARRED = { checks: true, invalid: false, formValid: true };
const REFUSED = { checks: false, invalid: true, formValid: false };

test.describe("a disabled or read-only form control", () => {
  for (const { tag, set, why, readonly } of CASES) {
    const bars = readonly ? (["disabled", "readonly"] as const) : (["disabled"] as const);
    for (const bar of bars) {
      test(`${tag}, ${why}, ${bar}: renders with no error and is valid, and is invalid again once no longer ${bar}`, async ({
        page,
      }) => {
        await open(page);
        await build(page, tag, set, bar);
        expect(await validity(page)).toEqual(BARRED);
        await page.evaluate((bar) => {
          document.getElementById("probe-control")?.removeAttribute(bar);
        }, bar);
        expect(await validity(page)).toEqual(REFUSED);
        await page.evaluate((bar) => {
          document.getElementById("probe-control")?.setAttribute(bar, "");
        }, bar);
        expect(await validity(page)).toEqual(BARRED);
      });
    }
  }
});
