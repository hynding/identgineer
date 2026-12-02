import type { Page } from "@playwright/test";
import { BACKEND_SITE, fakeBackend } from "./backend";
import { expectAccountLink, openAccount } from "./account-page";
import { expect, test } from "./fixtures";
import { LAYOUTS, hydrated } from "./pages";
import { BACKEND_ORIGIN, TRACKING_KEY } from "./port";

// What every page of the build with a backend gains: the account's link in the shell's actions,
// which moves nothing when the page learns who is signed in, and the consent banner of the site's
// own tracker, which sends nothing before the visitor agrees. And what the build without one says.

const CLIENT_BUILD = "**/build/site.esm.js";

/** The boxes of the bar's parts that the account's link could push: its links and actions. */
function barBoxes(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        'a[slot="navigation"], [slot="actions"], a[slot="brand"]',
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

  test("puts Analytics choices in the footer where its other content starts, in every layout", async ({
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
          return {
            choices: left('.site-footer idg-icon[name="shield"]'),
            links: left(".site-footer-pages li:first-child a"),
            colophon: left(".site-footer .colophon"),
          };
        });
        if (starts.choices === undefined || starts.choices !== starts.links) {
          problems.push(`${layout} at ${String(width)}px: ${JSON.stringify(starts)}`);
        } else if (starts.links !== starts.colophon) {
          problems.push(`${layout} at ${String(width)}px: ${JSON.stringify(starts)}`);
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
      await expect(page.locator("form")).toHaveCount(0);
    }
  });
});
