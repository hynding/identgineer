import { expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { FRAMEWORKS } from "./frameworks.ts";
import { builtExample } from "./paths.ts";
import { AT_START, defineSharedSmoke, openPage, test } from "./shared-smoke.ts";
import { policyFor, STRICT_POLICY } from "./static-server.ts";

// The policy the Vue example is served with, written out: the site's, with `trusted-types vue` in place of `'none'`.
const VUE_EXAMPLE_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types vue";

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

test("v-model.trim, .number and .lazy keep what is typed, and give the state what Vue's own would", async ({
  page,
}) => {
  await openPage(page, "vue");
  await page.locator("#trimmed input").click();
  await page.keyboard.type("a b c ", { delay: 20 });
  await expect(page.locator("#trimmed-echo")).toHaveText('"a b c"');
  await expect(page.locator("#trimmed input")).toHaveValue("a b c ");
  await page.locator("#amount input").click();
  await page.keyboard.type("1.50", { delay: 20 });
  await expect(page.locator("#amount-echo")).toHaveText("1.5");
  await expect(page.locator("#amount input")).toHaveValue("1.50");
  await page.locator("#committed input").click();
  await page.keyboard.type("zz", { delay: 20 });
  await expect(page.locator("#committed-echo")).toHaveText('""');
  await expect(page.locator("#committed input")).toHaveValue("zz");
  await page.locator("#trimmed input").click();
  await expect(page.locator("#committed-echo")).toHaveText('"zz"');
  await expect(page.locator("#trimmed")).not.toHaveAttribute("modelmodifiers", /.*/);
});

// The site's policy is `trusted-types 'none'`, and Vue's runtime creates a Trusted Types policy called
// `vue` as it loads, which that directive makes the browser report as a violation. The page loads and
// works all the same, until Vue sets markup from a string: a run of 20 or more static elements is
// made from one, with `innerHTML`, through that policy, and under `'none'` the browser refuses it. So
// an app under the site's policy as it is breaks on a long static template, and the policy the example
// is served with (`trusted-types vue`, which every other test uses) is what such an app needs.
test("under the site's policy, as it is, the page loads and reports only Vue's own policy, but a long static run is refused", async ({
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
  await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
  await page.locator("#name input").fill("Ada");
  await expect(page.locator("#greeting")).toHaveText("Hello, Ada");
  expect(problems.length).toBeGreaterThan(0);
  for (const problem of problems) expect(problem, problem).toMatch(/trusted/i);
  expect(problems.some((problem) => problem.includes("'vue'"))).toBe(true);
  problems.length = 0;

  await page.locator("#show-notes").click();
  await expect.poll(() => problems.join("\n")).toMatch(/TrustedHTML/);
  await expect(page.locator("#notes li")).toHaveCount(0);
  problems.length = 0;
});

test("under the policy it is served with, a long static run renders, with no violation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
  await page.locator("#show-notes").click();
  await expect(page.locator("#notes li")).toHaveCount(24);
  await expect(page.locator("#notes li").last()).toHaveText("Note 24");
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

  test("is served with the site's policy and the one Trusted Types policy Vue makes, and no violation", async ({
    page,
  }) => {
    expect(FRAMEWORKS.vue.trustedTypePolicies).toEqual(["vue"]);
    expect(policyFor(FRAMEWORKS.vue.trustedTypePolicies)).toBe(VUE_EXAMPLE_POLICY);
    const response = await page.goto("/");
    const policy = response?.headers()["content-security-policy"] ?? "";
    expect(policy.split("; ")).toContain("trusted-types vue");
    expect(policy).not.toContain("trusted-types 'none'");
    await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
  });
});
