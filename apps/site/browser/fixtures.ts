import { test as base, expect } from "@playwright/test";
import { watchPage } from "./watch-page";

/**
 * Every page is served with the headers the build wrote, so a policy or Trusted Types violation
 * shows up as a console error and as a violation the page reports. Treating each of those, any
 * other console error or warning, uncaught exception or request to another origin as a failure
 * (`watch-page.ts`) turns each browser test into a policy test as well.
 */
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const problems = await watchPage(page, baseURL ?? "http://invalid");
    await use(page);
    expect(problems, "console errors, policy violations, page errors or foreign requests").toEqual(
      [],
    );
  },
});

export { expect };
