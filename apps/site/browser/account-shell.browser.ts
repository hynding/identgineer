import type { Locator, Page } from "@playwright/test";
import { REGISTRY } from "@identgineer/variations";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { accountLink, expectAccountLink, openAccount } from "./account-page";
import { expectNoAxeViolations } from "./accessibility";
import { expect, test } from "./fixtures";
import { ENGINES, settled } from "./misfits";
import { LAYOUTS, hydrated } from "./pages";
import { BACKEND_ORIGIN, TRACKING_KEY } from "./port";

// What every page of the build with a backend gains: the account's link in the shell's actions,
// which moves nothing when the page learns who is signed in, and the consent banner of the site's
// own tracker, which sends nothing before the visitor agrees. And what the build without one says.

const CLIENT_BUILD = "**/build/site.esm.js";

/**
 * The boxes of the bar's parts that the account's link could push: its links and the actions'
 * buttons (their tooltips and the account's link draw no box of their own).
 */
function barBoxes(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        'a[slot="navigation"], [slot="actions"] idg-button, a[slot="brand"]',
      ),
    ].map((element) => {
      const box = element.getBoundingClientRect();
      const round = (value: number) => Math.round(value * 2) / 2;
      return `${element.tagName.toLowerCase()} ${String(round(box.x))},${String(round(box.y))} ${String(round(box.width))}x${String(round(box.height))}`;
    }),
  );
}

test.describe("the account's link in the build with a backend @account-shell", () => {
  test.use({ baseURL: BACKEND_SITE });

  for (const signedIn of [false, true]) {
    test(`moves nothing in the bar when the page learns the visitor is ${signedIn ? "signed in" : "signed out"}, in every layout`, async ({
      page,
      context,
    }) => {
      test.setTimeout(90_000);
      const backend = await fakeBackend(context);
      backend.addUser();
      if (signedIn) await backend.signIn();
      const problems: string[] = [];
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        for (const layout of LAYOUTS) {
          await page.route(CLIENT_BUILD, (route) =>
            route.fulfill({ contentType: "text/javascript", body: "" }),
          );
          await page.goto(`/docs/?idg-layout=${layout}`);
          await page.evaluate(() => document.fonts.ready);
          const before = await barBoxes(page);
          await page.unroute(CLIENT_BUILD);
          await page.goto(`/docs/?idg-layout=${layout}`);
          await hydrated(page, "site-content-page");
          await expectAccountLink(
            page,
            signedIn ? "Account" : "Sign in",
            signedIn ? "/account/" : "/account/sign-in/",
          );
          const after = await barBoxes(page);
          if (JSON.stringify(before) !== JSON.stringify(after)) {
            problems.push(`${layout} at ${String(width)}px: ${JSON.stringify({ before, after })}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  }
});

/** The shell's two actions, drawn as their icons, each with the tooltip that shows its name. */
function shellActions(page: Page, signedIn: boolean) {
  const tooltip = (host: string) => page.locator(host).locator('[part="tooltip"]');
  return [
    {
      name: "Appearance",
      control: page.getByRole("button", { name: "Appearance", exact: true }),
      tooltip: tooltip('idg-tooltip[slot="actions"]'),
    },
    {
      name: signedIn ? "Account" : "Sign in",
      control: accountLink(page),
      tooltip: tooltip("site-account-link idg-tooltip"),
    },
  ];
}

/** Moves focus with Tab, as a keyboard does, until it is on `control`. */
async function tabTo(page: Page, control: Locator): Promise<void> {
  for (let presses = 0; presses < 80; presses += 1) {
    await page.keyboard.press("Tab");
    if (await control.evaluate((element) => element.matches(":focus"))) return;
  }
  throw new Error("Tab never reached the control");
}

/** Opens the navigation's panel where the window is narrow enough to have one. */
async function openMenu(page: Page): Promise<boolean> {
  const menu = page.getByRole("button", { name: "Menu" });
  if (!(await menu.isVisible())) return false;
  await menu.click();
  // The panel slides in: the actions are where they stay once the first link has stopped moving.
  await page.evaluate(async () => {
    const first = document.querySelector('a[slot="navigation"]');
    let before: number | undefined;
    let still = 0;
    for (let tries = 0; tries < 90 && still < 3; tries += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = first?.getBoundingClientRect().left;
      still = now !== undefined && now === before ? still + 1 : 0;
      before = now;
    }
  });
  return true;
}

/** Where a shown tooltip falls short: outside the window, or over its control. */
async function tooltipProblems(tooltip: Locator, control: Locator): Promise<string[]> {
  return tooltip.evaluate(
    (surface, trigger) => {
      const box = surface.getBoundingClientRect();
      const own = trigger.getBoundingClientRect();
      const problems: string[] = [];
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      if (box.left < 0 || box.top < 0 || box.right > width || box.bottom > height) {
        problems.push(
          `outside the window: ${JSON.stringify(box)} in ${String(width)}x${String(height)}`,
        );
      }
      const overlaps =
        box.left < own.right &&
        own.left < box.right &&
        box.top < own.bottom &&
        own.top < box.bottom;
      if (overlaps) problems.push(`over its control: ${JSON.stringify({ box, own })}`);
      return problems;
    },
    await control.elementHandle(),
  );
}

test.describe("the names of the shell's actions @account-shell", () => {
  test.use({ baseURL: BACKEND_SITE });

  for (const signedIn of [false, true]) {
    test(`shows each action's name over it on hover and on keyboard focus, and hides it on Escape and blur, ${signedIn ? "signed in" : "signed out"}`, async ({
      page,
      context,
    }) => {
      const backend = await fakeBackend(context);
      backend.addUser();
      if (signedIn) await backend.signIn();
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto("/docs/");
      await hydrated(page, "site-content-page");
      await expectAccountLink(
        page,
        signedIn ? "Account" : "Sign in",
        signedIn ? "/account/" : "/account/sign-in/",
      );
      for (const { name, control, tooltip } of shellActions(page, signedIn)) {
        await expect(control).toHaveAccessibleName(name);
        await expect(control).toHaveAccessibleDescription("");
        await expect(tooltip).toBeHidden();
        await control.hover();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveText(name);
        await page.keyboard.press("Escape");
        await expect(tooltip).toBeHidden();
        await page.mouse.move(1, 450);
        await tabTo(page, control);
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toHaveText(name);
        await page.keyboard.press("Escape");
        await expect(tooltip).toBeHidden();
        await expect(control).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        await expect(tooltip).toBeVisible();
        await page.keyboard.press("Tab");
        await expect(tooltip).toBeHidden();
        await page.mouse.click(1, 450);
      }
    });
  }

  test("follows the account link's name from the served page's to the signed-in visitor's", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    await backend.signIn();
    await page.setViewportSize({ width: 1280, height: 900 });
    const [, account] = shellActions(page, true);
    if (!account) throw new Error("no account link");
    await page.route(CLIENT_BUILD, (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await page.goto("/docs/");
    await expect(account.tooltip).toHaveText("Sign in");
    await page.unroute(CLIENT_BUILD);
    await page.goto("/docs/");
    await hydrated(page, "site-content-page");
    await expectAccountLink(page, "Account", "/account/");
    await expect(account.tooltip).toHaveText("Account");
    await account.control.hover();
    await expect(account.tooltip).toBeVisible();
  });

  test("keeps the strip of actions no taller than with a small button that says its name in words, in every design and UX mode", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const backend = await fakeBackend(context);
    backend.addUser();
    const problems: string[] = [];
    for (const [layout, width] of [
      ["top-bar", 1280],
      ["dashboard", 528],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/docs/?idg-layout=${layout}`);
      await hydrated(page, "site-content-page");
      await expectAccountLink(page, "Sign in", "/account/sign-in/");
      for (const design of REGISTRY.design.variations.map((variation) => variation.id)) {
        for (const ux of REGISTRY.ux.variations.map((variation) => variation.id)) {
          // The strip with the icon actions, then with a small button that says its name in their
          // place, as the strip had before the actions were drawn as icons.
          const heights = await page.evaluate(
            async ([designId, uxId]) => {
              const root = document.documentElement;
              root.setAttribute("data-design", designId);
              root.setAttribute("data-ux", uxId);
              const frames = async () => {
                for (let frame = 0; frame < 3; frame += 1) {
                  await new Promise((resolve) => requestAnimationFrame(resolve));
                }
              };
              const strip = () =>
                document
                  .querySelector("idg-layout")
                  ?.shadowRoot?.querySelector('[part="actions"]')
                  ?.getBoundingClientRect().height ?? -1;
              await frames();
              const icons = strip();
              const actions = [
                ...document.querySelectorAll<HTMLElement>('idg-layout > [slot="actions"]'),
              ];
              const words = document.createElement("idg-button") as HTMLElement & {
                componentOnReady: () => Promise<unknown>;
              };
              words.setAttribute("slot", "actions");
              words.setAttribute("variant", "secondary");
              words.setAttribute("size", "sm");
              words.textContent = "Appearance";
              for (const action of actions) action.style.display = "none";
              document.querySelector("idg-layout")?.append(words);
              await words.componentOnReady();
              await frames();
              const named = strip();
              words.remove();
              for (const action of actions) action.style.removeProperty("display");
              return { icons, named };
            },
            [design, ux] as const,
          );
          if (heights.icons > heights.named + 0.05) {
            problems.push(
              `${design} ${ux} in ${layout} at ${String(width)}px: ${JSON.stringify(heights)}`,
            );
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  for (const engine of ENGINES) {
    for (const anchoring of ["CSS", "script"] as const) {
      test(`keeps each name inside the window and off its control, placed by ${anchoring}${engine.name}, in top-bar and dashboard, the panel open or not`, async ({
        page,
        context,
      }) => {
        test.setTimeout(120_000);
        const backend = await fakeBackend(context);
        backend.addUser();
        if (anchoring === "script") {
          await page.addInitScript(() => {
            // A browser without CSS anchor positioning, where the tooltip places itself by script.
            const original = CSS.supports.bind(CSS);
            const refused = (text: string) => /anchor|position-area/.test(text);
            const supports = (property: string, value?: string): boolean =>
              value === undefined
                ? !refused(property) && original(property)
                : !refused(`${property}: ${value}`) && original(property, value);
            CSS.supports = supports;
          });
        }
        const problems: string[] = [];
        for (const layout of ["top-bar", "dashboard"]) {
          for (const width of [320, 1280, 1920]) {
            // In top-bar the actions stay beside an open panel; dashboard's panel is a modal drawer,
            // which holds focus and leaves the actions behind it.
            for (const panel of layout === "top-bar" ? [false, true] : [false]) {
              await page.setViewportSize({ width, height: 900 });
              await page.goto(`/docs/?idg-layout=${layout}`);
              await hydrated(page, "site-content-page");
              await expectAccountLink(page, "Sign in", "/account/sign-in/");
              if (engine.strip) await engine.strip(page);
              await settled(page);
              if (panel && !(await openMenu(page))) continue;
              for (const { name, control, tooltip } of shellActions(page, false)) {
                await tabTo(page, control);
                await expect(tooltip).toBeVisible();
                await settled(page);
                for (const problem of await tooltipProblems(tooltip, control)) {
                  problems.push(
                    `${layout} at ${String(width)}px${panel ? ", panel open" : ""}, ${name}: ${problem}`,
                  );
                }
                await page.keyboard.press("Escape");
                await expect(tooltip).toBeHidden();
              }
            }
          }
        }
        expect(problems).toEqual([]);
      });
    }
  }

  test("is clean in axe while a name shows, at 320 and 1280px", async ({ page, context }) => {
    const backend = await fakeBackend(context);
    backend.addUser();
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/docs/");
      await hydrated(page, "site-content-page");
      await expectAccountLink(page, "Sign in", "/account/sign-in/");
      for (const { control, tooltip } of shellActions(page, false)) {
        await tabTo(page, control);
        await expect(tooltip).toBeVisible();
        // Read once it has faded in: halfway, its colours are not yet the ones it is drawn in.
        await tooltip.evaluate((surface) =>
          Promise.all(surface.getAnimations().map((animation) => animation.finished)),
        );
        await expectNoAxeViolations(page);
        await page.keyboard.press("Escape");
      }
    }
  });
});

test.describe("the site's own tracker @account-shell", () => {
  test.use({ baseURL: BACKEND_SITE });

  test("asks once, sends nothing before the visitor agrees, then each page's path with the key and nothing else", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    await page.goto("/");
    await hydrated(page, "site-home");
    const banner = page.locator("idg-consent-banner");
    await expect(banner.getByRole("button", { name: "Accept analytics" })).toBeVisible();
    await page.goto("/docs/");
    await hydrated(page, "site-content-page");
    expect(backend.ingested).toEqual([]);
    await banner.getByRole("button", { name: "Accept analytics" }).click();
    await expect.poll(() => backend.pageViews(), { timeout: 15_000 }).toEqual(["/docs/"]);
    await openAccount(page, "/account/reset/?code=secret-code-123");
    await expect
      .poll(() => backend.pageViews(), { timeout: 15_000 })
      .toEqual(["/docs/", "/account/reset/"]);
    await expect(banner.getByRole("button", { name: "Accept analytics" })).toBeHidden();
    for (const { headers, body } of backend.ingested) {
      expect(headers["x-idg-write-key"]).toBe(TRACKING_KEY);
      expect(headers.referer).toBeUndefined();
      expect(headers.cookie).toBeUndefined();
      expect(body).not.toContain("secret-code");
    }
  });

  test("sends nothing once the visitor declines, and the footer opens the choice again", async ({
    page,
    context,
  }) => {
    const backend = await fakeBackend(context);
    await page.goto("/docs/");
    await hydrated(page, "site-content-page");
    await page.locator("idg-consent-banner").getByRole("button", { name: "Decline" }).click();
    await page.goto("/identity/");
    await hydrated(page, "site-content-page");
    await page.getByRole("button", { name: "Analytics choices" }).click();
    await expect(page.locator("idg-consent-preferences").getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(backend.ingested).toEqual([]);
  });

  test("puts Analytics choices and each line of the colophon in the footer where its other content starts, in every layout", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    await fakeBackend(context);
    await page.addInitScript(() => {
      localStorage.setItem(
        "idg.tracking.consent.v1",
        JSON.stringify({ state: "denied", version: 1, decidedAt: 1 }),
      );
    });
    const problems: string[] = [];
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const layout of LAYOUTS) {
        await page.goto(`/docs/?idg-layout=${layout}`);
        await hydrated(page, "site-content-page");
        const starts = await page.evaluate(() => {
          const left = (selector: string) => {
            const element = document.querySelector(selector);
            return element === null ? undefined : Math.round(element.getBoundingClientRect().left);
          };
          // Where each line of the colophon's text starts, which its alignment decides.
          const lineStarts = (selector: string) => {
            const element = document.querySelector(selector);
            if (element === null) return [];
            const range = document.createRange();
            range.selectNodeContents(element);
            const lines = new Map<number, number>();
            for (const rect of range.getClientRects()) {
              const top = Math.round(rect.top);
              lines.set(top, Math.min(lines.get(top) ?? Infinity, Math.round(rect.left)));
            }
            return [...lines.values()];
          };
          return {
            choices: left('.site-footer idg-icon[name="shield"]'),
            links: left(".site-footer-pages li:first-child a"),
            colophon: left(".site-footer .colophon"),
            colophonLines: lineStarts(".site-footer .colophon"),
          };
        });
        if (starts.choices === undefined || starts.choices !== starts.links) {
          problems.push(`${layout} at ${String(width)}px: ${JSON.stringify(starts)}`);
        } else if (starts.links !== starts.colophon) {
          problems.push(`${layout} at ${String(width)}px: ${JSON.stringify(starts)}`);
        } else if (
          starts.colophonLines.length === 0 ||
          starts.colophonLines.some((line) => line !== starts.links)
        ) {
          problems.push(
            `${layout} at ${String(width)}px, colophon's lines: ${JSON.stringify(starts)}`,
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });

  test("says in the footer that its only other site is its CMS", async ({ page, context }) => {
    await fakeBackend(context);
    await page.goto("/docs/");
    await hydrated(page, "site-content-page");
    await expect(page.locator(".site-footer .colophon")).toHaveText(
      "Built from its own components and tokens. The only other site it sends requests to is its CMS, for your account and, once you agree, to count page views. MIT licence.",
    );
  });

  test("allows the backend in the policy and nothing else, and keeps the account's pages out of caches, indexes and referrers", async ({
    request,
  }) => {
    const directives = (policy: string) =>
      new Map(
        policy.split(";").map((directive) => {
          const [name = "", ...values] = directive.trim().split(/\s+/);
          return [name, values.join(" ")];
        }),
      );
    const account = await request.get(`${BACKEND_SITE}/account/`);
    const policy = directives(account.headers()["content-security-policy"] ?? "");
    expect(policy.get("connect-src")).toBe(BACKEND_ORIGIN);
    expect(policy.get("form-action")).toBe("'self'");
    expect(account.headers()["cache-control"]).toBe("no-store");
    expect(account.headers()["x-robots-tag"]).toBe("noindex");
    expect(account.headers()["referrer-policy"]).toBe("same-origin");
    const reset = await request.get(`${BACKEND_SITE}/account/reset/`);
    expect(reset.headers()["x-robots-tag"]).toBe("noindex");
    expect(reset.headers()["referrer-policy"]).toBe("no-referrer");
    const docs = await request.get(`${BACKEND_SITE}/docs/`);
    expect(docs.headers()["x-robots-tag"]).toBeUndefined();
    expect(docs.headers()["referrer-policy"]).toBe("same-origin");
    expect(directives(docs.headers()["content-security-policy"] ?? "").get("connect-src")).toBe(
      BACKEND_ORIGIN,
    );
  });
});

test.describe("the build without a backend @account-shell", () => {
  test("says in the footer that it sends no request to any other site", async ({ page }) => {
    await page.goto("/docs/");
    await hydrated(page, "site-content-page");
    await expect(page.locator(".site-footer .colophon")).toHaveText(
      "Built from its own components and tokens, with no request to any other site. MIT licence.",
    );
  });

  test("says on every account page that this build has none, links to how to run one, and asks nothing", async ({
    page,
  }) => {
    for (const path of ["/account/sign-in/", "/account/", "/dashboard/"]) {
      await openAccount(page, path);
      const notice = page.locator("idg-alert.account-notice");
      await expect(notice).toContainText("This build has no backend");
      await expect(notice.getByRole("link", { name: "Getting started" })).toHaveAttribute(
        "href",
        "/docs/getting-started/",
      );
      await expect(page.locator("idg-consent-banner")).toHaveCount(0);
      await expect(page.locator("idg-sign-in")).toHaveCount(0);
      await expectAccountLink(page, "Sign in", "/account/sign-in/");
    }
  });
});

test.describe("the account's pages without JavaScript @account-shell", () => {
  test.use({ javaScriptEnabled: false, baseURL: BACKEND_SITE });

  test("say they need it, and that every other page does not", async ({ page }) => {
    for (const path of ["/account/sign-in/", "/account/", "/dashboard/", "/account/reset/"]) {
      await page.goto(path);
      await expect(page.locator(".account-script-note")).toBeVisible();
      await expect(page.locator(".account-script-note")).toContainText(
        "This page needs JavaScript",
      );
      await expect(page.locator(".account-waiting")).toBeHidden();
      // A form is in the prerendered page, to keep its place, and is not drawn without a script.
      await expect(page.locator("form:visible")).toHaveCount(0);
    }
  });
});
