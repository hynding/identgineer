import { test as base } from "@playwright/test";
import { listPolicyViolations } from "./policy-violations";

/**
 * The test that makes the browser fail to fetch the editor's script gets the console's own notes of
 * that failure, and these two only: the note of the refused request and the note that the module
 * could not be fetched. Any other console error or warning, page error, dialog or request to
 * another origin is a problem, as it is in every other test.
 */
const FETCH_FAILURE =
  /^(Failed to load resource: net::ERR_INTERNET_DISCONNECTED|Failed to fetch dynamically imported module)/;

export const test = base.extend<{ problems: string[] }>({
  problems: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL ?? "http://invalid").origin;
    const problems: string[] = [];
    await listPolicyViolations(page, problems);
    page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      if (!FETCH_FAILURE.test(message.text())) {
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
