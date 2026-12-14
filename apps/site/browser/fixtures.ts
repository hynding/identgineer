import { test as base, expect } from "@playwright/test";
import { listPolicyViolations } from "./policy-violations";
import { BACKEND_ORIGIN } from "./port";

/**
 * Every page is served with the headers the build wrote, so a policy or Trusted Types violation
 * shows up as a console error, and each policy violation the page reports is a problem as well
 * (`policy-violations.ts`), as is every other console error. Treating any console error or warning, uncaught exception or request
 * to another origin as a failure turns each browser test into a policy test as well.
 *
 * The expected errors are the browser's note that the 404 page itself came with a 404 status, and
 * its note that a request to the backend of the build with one failed or was refused: the account's
 * suites answer those requests in the browser (`backend.ts`) and refuse some on purpose. That
 * backend is the one other origin a page may ask.
 */
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL ?? "http://invalid").origin;
    const problems: string[] = [];
    await listPolicyViolations(page, problems);
    page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      const location = message.location().url;
      const ownStatus =
        message.text().includes("status of 404") &&
        page.mainFrame().url().split("#")[0] === location;
      const backendAnswer =
        message.text().startsWith("Failed to load resource") &&
        location.startsWith(`${BACKEND_ORIGIN}/`);
      if (!ownStatus && !backendAnswer)
        problems.push(`console ${message.type()}: ${message.text()}`);
    });
    page.on("pageerror", (error) => {
      problems.push(`page error: ${error.message}`);
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol !== "data:" && url.origin !== origin && url.origin !== BACKEND_ORIGIN) {
        problems.push(`request to another origin: ${request.url()}`);
      }
    });
    await use(page);
    expect(problems, "console errors, policy violations, page errors or foreign requests").toEqual(
      [],
    );
  },
});

export { expect };
