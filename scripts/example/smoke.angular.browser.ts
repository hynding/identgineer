import { expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FRAMEWORKS } from "./frameworks.ts";
import { builtExample } from "./paths.ts";
import { AT_START, defineSharedSmoke, openPage, test } from "./shared-smoke.ts";
import { policyFor } from "./static-server.ts";

// The policy the Angular example is served with, written out: the site's, unchanged.
const ANGULAR_EXAMPLE_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

defineSharedSmoke("angular");

test("ngModel is two-way on each control of the contact form: the element changes the state, and the state the element", async ({
  page,
}) => {
  await openPage(page, "angular");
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

test("a reactive form is two-way too: the controls change the group, and the group the controls", async ({
  page,
}) => {
  await openPage(page, "angular");
  await expect(page.locator("#account-echo")).toHaveText("Account: no nickname, alerts off");
  await page.locator("#nickname input").pressSequentially("Lin");
  await page.locator("#alerts").click(AT_START);
  await expect(page.locator("#account-echo")).toHaveText("Account: Lin, alerts on");
  await page.locator("#fill-account").click();
  await expect(page.locator("#nickname")).toHaveJSProperty("value", "Ada");
  await expect(page.locator("#alerts")).toHaveJSProperty("checked", true);
  await expect(page.locator("#account-echo")).toHaveText("Account: Ada, alerts on");
});

test("disabling the form disables the elements, and enabling it enables them", async ({ page }) => {
  await openPage(page, "angular");
  await page.locator("#toggle-account").click();
  await expect(page.locator("#nickname")).toHaveJSProperty("disabled", true);
  await expect(page.locator("#alerts")).toHaveJSProperty("disabled", true);
  await expect(page.locator("#nickname input")).toBeDisabled();
  await page.locator("#toggle-account").click();
  await expect(page.locator("#nickname")).toHaveJSProperty("disabled", false);
  await expect(page.locator("#alerts")).toHaveJSProperty("disabled", false);
  await expect(page.locator("#nickname input")).toBeEnabled();
});

test("a control is touched when the focus leaves its element, and not before", async ({ page }) => {
  await openPage(page, "angular");
  await page.locator("#nickname input").focus();
  await page.keyboard.type("x");
  await expect(page.locator("#nickname-touched")).toHaveText("Nickname not touched");
  await page.locator("#alerts").focus();
  await expect(page.locator("#nickname-touched")).toHaveText("Nickname touched");
});

// The first element of a tag is made before its directive defines the tag, and an element out of the
// document is not upgraded when its tag is defined. Content projected into a conditional
// <ng-content>, and a component created and checked before it is attached, are both made and
// written that way; the inputs must survive the element's upgrade, the defaults of its class fields
// included (a progress's max is 100, an accordion item's open is false).
test("an element written before it is in the document keeps its inputs: projected into a conditional <ng-content>", async ({
  page,
}) => {
  await openPage(page, "angular");
  expect(await page.locator("idg-progress").count()).toBe(0);
  await page.locator("#reveal").click();
  await expect(page.locator("#projected-progress.hydrated")).toHaveCount(1);
  await expect(page.locator("#projected-progress")).toHaveJSProperty("max", 80);
  await expect(page.locator("#projected-progress")).toHaveJSProperty("value", 40);
});

test("an element written before it is in the document keeps its inputs: a component checked before it is attached", async ({
  page,
}) => {
  await openPage(page, "angular");
  expect(await page.locator("idg-accordion-item").count()).toBe(0);
  await page.locator("#create-item").click();
  await expect(page.locator("#created-item.hydrated")).toHaveCount(1);
  await expect(page.locator("#created-item")).toHaveJSProperty("open", true);
  await expect(page.locator("#created-item")).toHaveJSProperty("heading", "Created");
});

// Angular makes its Trusted Types policy `angular` only when it first sets markup from a string, so
// the page loads under the site's `trusted-types 'none'` with no violation, which every other test
// shows. An `[innerHTML]` binding is what makes it, and under `'none'` the browser refuses both the
// policy and the markup: the binding throws, and the note stays empty.
test("under the policy it is served with, an [innerHTML] binding is refused, and the rest of the page works", async ({
  page,
  problems,
}) => {
  await openPage(page, "angular");
  await page.locator("#show-note").click();
  await expect.poll(() => problems.join("\n")).toMatch(/TrustedHTML/);
  await expect(page.locator("#note")).toHaveCount(1);
  await expect(page.locator("#note")).toHaveText("");
  for (const problem of problems) expect(problem, problem).toMatch(/trusted/i);
  problems.length = 0;
  await page.locator("#name input").fill("Ada");
  await expect(page.locator("#greeting")).toHaveText("Hello, Ada");
});

test("with `trusted-types angular` added, the binding renders the markup Angular's sanitiser kept", async ({
  page,
}) => {
  await page.route("**/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": policyFor(["angular"]) },
    });
  });
  await page.goto("/");
  await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
  await page.locator("#show-note").click();
  await expect(page.locator("#note")).toHaveText("A bold note.");
  await expect(page.locator("#note b")).toHaveText("bold");
});

test.describe("the built page, as Angular's", () => {
  const built = builtExample("angular", process.env);
  const scripts = () =>
    readdirSync(built)
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(join(built, file), "utf8"));

  test("holds no compiler of Angular: it was compiled ahead of time, and makes no `angular#unsafe-jit` policy", () => {
    const texts = scripts();
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(text).not.toContain("angular#unsafe-jit");
  });

  test("holds the elements the page uses, and none of those it does not", () => {
    const text = scripts().join("\n");
    for (const tag of ["idg-input", "idg-switch", "idg-dialog", "idg-toast"]) {
      expect(text, tag).toContain(`"${tag}"`);
    }
    for (const tag of ["idg-sparkline", "idg-event-table", "idg-brand-editor", "idg-menu"]) {
      expect(text, tag).not.toContain(`"${tag}"`);
    }
  });

  // Every element module imports Stencil's runtime, whose lazy loader builds `import()` of
  // `./${bundleId}.entry.js`: the build keeps it and warns of the glob, but no element here is lazy.
  test("keeps the lazy loader of Stencil's runtime, which the build warns of, and never runs it: no `.entry.js` is built or asked for", async ({
    page,
  }) => {
    expect(scripts().join("\n")).toContain(".entry.js");
    expect(readdirSync(built).filter((file) => file.endsWith(".entry.js"))).toEqual([]);
    const asked: string[] = [];
    page.on("request", (request) => asked.push(new URL(request.url()).pathname));
    await openPage(page, "angular");
    await page.locator("#reveal").click();
    await expect(page.locator("#projected-progress.hydrated")).toHaveCount(1);
    await page.locator("#create-item").click();
    await expect(page.locator("#created-item.hydrated")).toHaveCount(1);
    const files = readdirSync(built);
    expect(asked).toContain("/");
    expect(asked.filter((path) => path !== "/" && !files.includes(path.slice(1)))).toEqual([]);
  });

  test("is served with the site's policy exactly, and no violation", async ({ page }) => {
    expect(FRAMEWORKS.angular.trustedTypePolicies).toEqual([]);
    expect(policyFor(FRAMEWORKS.angular.trustedTypePolicies)).toBe(ANGULAR_EXAMPLE_POLICY);
    const response = await page.goto("/");
    expect(response?.headers()["content-security-policy"]).toBe(ANGULAR_EXAMPLE_POLICY);
    await expect(page.locator("idg-input#name.hydrated")).toHaveCount(1);
    // That nothing was reported, a violation included, is checked by the fixture of every test.
  });
});
