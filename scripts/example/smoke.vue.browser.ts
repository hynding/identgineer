import { expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { FRAMEWORKS, variantOf } from "./frameworks.ts";
import { builtExample } from "./paths.ts";
import { AT_START, defineSharedSmoke, openPage, test } from "./shared-smoke.ts";
import { STRICT_POLICY } from "./static-server.ts";

defineSharedSmoke("vue");

test("v-model is two-way on each control the page uses: the element changes the state, and the state the element", async ({
  page,
}) => {
  await openPage(page, "vue");
  // The element changes the state, at each keystroke of a text control.
  await page.locator("#name input").pressSequentially("Ad");
  await expect(page.locator("#greeting")).toHaveText("Hello, Ad");
  await page.locator("#message textarea").pressSequentially("Hi");
  await expect(page.locator("#message-echo")).toHaveText("Message: 2 characters");
  await page.locator("#topic select").selectOption("bug");
  await page.locator("#plan idg-radio", { hasText: "team" }).click(AT_START);
  await page.locator("#agree").click(AT_START);
  await page.locator("#send").click();
  await expect(page.locator("#sent")).toContainText("Sent by Ad about a bug on the team plan.");
  // The state changes the element.
  await page.locator("#reset").click();
  await expect(page.locator("#greeting")).toHaveText("Hello, stranger");
  await expect(page.locator("#message-echo")).toHaveText("Message: 0 characters");
  await expect(page.locator("#name")).toHaveJSProperty("value", "");
  await expect(page.locator("#message")).toHaveJSProperty("value", "");
  await expect(page.locator("#topic")).toHaveJSProperty("value", "question");
  await expect(page.locator("#plan")).toHaveJSProperty("value", "free");
  await expect(page.locator("#agree")).toHaveJSProperty("checked", false);
  await expect(page.locator("#send button")).toBeDisabled();
});

// Vue reports a mistake (an unresolved component, a prop of the wrong type, a hydration mismatch) in a
// development build only, so this is the page built that way (dist/dev). Any warning fails the test.
test("the development build of the page, used the same way, raises no warning of Vue's", async ({
  page,
}) => {
  await page.goto("/dev/index.html");
  await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
  await page.locator("#name input").fill("Ada");
  await page.locator("#topic select").selectOption("idea");
  await page.locator("#agree").click(AT_START);
  await page.locator("#send").click();
  await expect(page.locator("#sent")).toContainText("Sent by Ada about a idea");
  await page.locator("#open-dialog").click();
  await page.locator("#dialog idg-button", { hasText: "Done" }).click();
  await expect(page.locator("#dialog-result")).toHaveText("closed: form");
  await page.locator("#hide-hint").click();
  await page.locator("#reset").click();
  await expect(page.locator("#greeting")).toHaveText("Hello, stranger");
});

test("hydrating server markup raises no warning, keeps what the elements add to themselves, and ends with the props set", async ({
  page,
}) => {
  await page.goto("/dev/hydrate.html");
  await expect(page.locator("idg-input#h-input.hydrated")).toHaveCount(1);
  await expect(page).toHaveTitle(/server markup in place/);
  await expect(page.locator("#h-input")).toHaveJSProperty("value", "Ada");
  await expect(page.locator("#h-input")).toHaveJSProperty("spellcheck", "false");
  await expect(page.locator("#h-input input")).toHaveAttribute("spellcheck", "false");
  await expect(page.locator("#h-check")).toHaveJSProperty("checked", false);
  await expect(page.locator("#h-button")).toHaveJSProperty("disabled", false);
  await expect(page.locator("#h-input")).toHaveClass(/wide/);
  await expect(page.locator("#h-input")).toHaveClass(/hydrated/);
});

// The site's policy is `trusted-types 'none'`, and Vue's runtime creates a Trusted Types policy called
// `vue` as it loads, which that directive makes the browser report as a violation. The page works
// all the same, and this holds both facts: the example is served with `trusted-types vue` (every
// other test), and under the site's policy as it is the one report is Vue's policy.
test("under the site's policy, as it is, Vue 3.5 works and reports only its own policy, and Vue 3.4 does not start", async ({
  page,
  problems,
}) => {
  await page.route("**/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": STRICT_POLICY },
    });
  });
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toBe(STRICT_POLICY);
  if (variantOf("vue", process.env) === "3.4") {
    // Vue 3.4 empties the container with innerHTML, which needs a policy (the example makes one called
    // `default`), and `trusted-types 'none'` allows none: the app does not start, and the report says why.
    await expect.poll(() => problems.join("\n")).toMatch(/named .default. violates/);
    await expect(page.locator("idg-input#name")).toHaveCount(0);
    problems.length = 0;
    return;
  }
  await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
  await page.locator("#name input").fill("Ada");
  await expect(page.locator("#greeting")).toHaveText("Hello, Ada");
  expect(problems.length).toBeGreaterThan(0);
  for (const problem of problems) expect(problem, problem).toMatch(/trusted/i);
  expect(problems.some((problem) => problem.includes("'vue'"))).toBe(true);
  problems.length = 0;
});

test.describe("the built page, as Vue's", () => {
  test("holds no template compiler: the runtime-only build is used, which needs no unsafe-eval", () => {
    const built = builtExample("vue", process.env);
    const scripts = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? scripts(join(directory, entry.name))
          : entry.name.endsWith(".js")
            ? [join(directory, entry.name)]
            : [],
      );
    const files = scripts(built).filter((file) => !file.startsWith(join(built, "dev") + sep));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      // A message of the compiler, which the runtime-only build does not hold.
      expect(readFileSync(file, "utf8"), file).not.toContain("Element is missing end tag");
    }
  });

  test("is served with the site's policy and the one Trusted Types policy Vue makes", () => {
    expect(FRAMEWORKS.vue.trustedTypePolicies).toEqual(["vue", "default"]);
  });
});
