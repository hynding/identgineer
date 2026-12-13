import { expect, test as base, type Page } from "@playwright/test";
import { editor } from "./brand-demo-page";

/**
 * The tests that upload a logo draw one, and the site's policy lets an image come from the site's
 * own files only: the browser refuses the picture's `data:` address and says so in its console,
 * once for each picture. That refusal is the one console message these tests allow, by this
 * pattern and no other. It is a known gap (issue 119, and the README's "Not done, and why"): the follow-up that
 * decides how a logo is drawn under the site's policy removes it, and the tests then fail where
 * they hold that the refusal happens (`refusals` is not empty), so the allowance goes with it.
 */
const LOGO_REFUSAL =
  /^(Loading the image 'data:image\/svg\+xml[^']*' violates|Refused to load the image 'data:image\/svg\+xml)[^]*img-src/;

/**
 * The tests' own watch of the page, in place of the other tests' fixture (which fails on any console
 * error and so would hide the refusal behind its own rule): `problems` lists the console's errors and
 * warnings other than the logo's refusal, any request to another origin, any page error and any
 * dialog, and `refusals` lists the logo refusals the console gave. Each test reads both.
 */
export const test = base.extend<{ problems: string[]; refusals: string[] }>({
  refusals: async ({ page }, use) => {
    const refusals: string[] = [];
    page.on("console", (message) => {
      if (LOGO_REFUSAL.test(message.text())) refusals.push(message.text().slice(0, 200));
    });
    await use(refusals);
  },
  problems: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL ?? "http://invalid").origin;
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      if (!LOGO_REFUSAL.test(message.text())) {
        problems.push(`console ${message.type()}: ${message.text().slice(0, 200)}`);
      }
    });
    page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
    page.on("dialog", (dialog) => {
      problems.push(`dialog: ${dialog.message()}`);
      void dialog.dismiss();
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol !== "data:" && url.origin !== origin) {
        problems.push(`request to another origin: ${request.url()}`);
      }
    });
    await use(problems);
  },
});

/** Chooses a file for the editor's logo, through the button that opens the browser's file chooser. */
export async function uploadLogo(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await editor(page).getByRole("button", { name: "Logo optional" }).click();
  await (await chooser).setFiles(path);
}

export { expect };
