import type { Page } from "@playwright/test";
import { BACKEND_SITE, fakeBackend, type FakeBackend } from "./backend";
import { landsOn, openAccount } from "./account-page";
import { expect, test } from "./fixtures";
import { sidewaysScroll } from "./pages";
import { BACKEND_ORIGIN } from "./port";

// The properties page and the dashboard against a fake of the CMS's content API, and against a
// backend that answers what it should not: markup and scripts in every text it sends, values as
// long as the model allows and longer, the wrong shapes, slow answers and dropped connections.

test.use({ baseURL: BACKEND_SITE });
test.describe.configure({ timeout: 60_000 });

/** Text a hostile backend puts in every field it can: markup, a script, bidi controls. */
const MARKUP = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
const BIDI = "‮gnp.exe‬";

async function signedIn(context: Parameters<typeof fakeBackend>[0]): Promise<FakeBackend> {
  const backend = await fakeBackend(context);
  backend.addUser();
  await backend.signIn();
  return backend;
}

/** Whether anything the backend sent became markup or ran: no element, no global it set. */
async function expectInert(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as { hacked?: unknown }).hacked)).toBeUndefined();
  expect(
    await page.evaluate(() => {
      const found: string[] = [];
      const walk = (root: Document | ShadowRoot) => {
        for (const element of root.querySelectorAll(
          "img[src='x'], script:not([src]):not([type])",
        )) {
          found.push(element.outerHTML);
        }
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot) walk(element.shadowRoot);
        }
      };
      walk(document);
      return found;
    }),
  ).toEqual([]);
}

test.describe("the properties page @account-data", () => {
  test("says there are none yet, and how to add one", async ({ page, context }) => {
    await signedIn(context);
    await openAccount(page, "/account/properties/");
    await expect(page.locator(".account-empty")).toContainText("No properties yet");
    await expect(page.locator(".property-snippet")).toContainText("Add the tracker to a site");
  });

  test("lists each property as text, with a link to its dashboard, and the snippet with the backend's endpoint and no key", async ({
    page,
    context,
  }) => {
    const backend = await signedIn(context);
    const long = `${"W".repeat(150)}${BIDI}`;
    const shop = backend.addProperty({ name: MARKUP, domain: "shop.example.com" });
    backend.addProperty({ name: long, domain: `${"a".repeat(60)}.example.com` });
    backend.addProperty({
      name: "Not Ada's",
      domain: "other.example.com",
      owner: "bo@example.com",
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 320, height: 900 });
    await openAccount(page, "/account/properties/");
    const items = page.locator(".property");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0).locator(".property-name")).toHaveText(MARKUP);
    await expect(items.nth(0).locator(".property-host")).toHaveText("shop.example.com");
    await expect(items.nth(1).locator(".property-name")).toHaveText(long);
    await expect(items.nth(0).getByRole("link", { name: "Open its dashboard" })).toHaveAttribute(
      "href",
      `/dashboard/?property=${shop}&range=7d`,
    );
    await expectInert(page);
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    const code = page.locator(".property-snippet code");
    await expect(code).toContainText(`"${BACKEND_ORIGIN}/api/ingest/events"`);
    await expect(code).toContainText("YOUR_PROPERTY_INGEST_KEY");
    await page.getByRole("button", { name: "Copy the snippet" }).click();
    await expect(page.locator(".property-snippet [role='status']")).toHaveText(
      "Copied the snippet.",
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await code.innerText());
  });

  for (const [what, answer] of [
    [
      "a server error",
      {
        status: 500,
        body: { data: null, error: { status: 500, name: "InternalServerError", message: MARKUP } },
      },
    ],
    [
      "a page of HTML",
      { status: 200, raw: `<html><body>${MARKUP}</body></html>`, contentType: "text/html" },
    ],
    [
      "the wrong shape",
      { status: 200, body: { data: [{ documentId: 7, name: ["x"] }], meta: {} } },
    ],
    ["a dropped connection", "abort"],
  ] as const) {
    test(`says the properties could not be loaded after ${what}, in its own words, and loads them again`, async ({
      page,
      context,
    }) => {
      const backend = await signedIn(context);
      backend.addProperty({ name: "Shop", domain: "shop.example.com" });
      backend.respond("GET", /^\/api\/properties$/, answer);
      await openAccount(page, "/account/properties/");
      const notice = page.locator(".account-notice");
      await expect(notice).toContainText("Your properties could not be loaded");
      await expect(notice).not.toContainText("InternalServerError");
      await expectInert(page);
      await notice.getByRole("button", { name: "Try again" }).click();
      await expect(page.locator(".property-name")).toHaveText("Shop");
    });
  }
});

/** The dashboard of a signed-in visitor with two properties, the first with 23 events. */
async function dashboard(page: Page, context: Parameters<typeof fakeBackend>[0], search = "") {
  const backend = await signedIn(context);
  const shop = backend.addProperty({ name: "Shop", domain: "shop.example.com" });
  const blog = backend.addProperty({ name: "Blog", domain: "blog.example.com" });
  backend.addEvents(shop, 23);
  backend.addEvents(blog, 2);
  await openAccount(page, `/dashboard/${search}`);
  return { backend, shop, blog };
}

const figures = (page: Page) => page.locator(".dashboard-figures idg-stat");
const rows = (page: Page) => page.locator("idg-event-table tbody tr");

test.describe("the dashboard @account-data", () => {
  test("shows the first property's figures over seven days and its newest events, and keeps the choice in the address", async ({
    page,
    context,
  }) => {
    const { shop } = await dashboard(page, context);
    await expect(page).toHaveURL(`${BACKEND_SITE}/dashboard/?property=${shop}&range=7d`);
    await expect(figures(page)).toHaveCount(3);
    await expect(figures(page).nth(0)).toHaveJSProperty("value", "536");
    await expect(figures(page).nth(1)).toHaveJSProperty("value", "1,610");
    await expect(figures(page).nth(2)).toHaveJSProperty("value", "161");
    await expect(page.locator("#figures-title")).toHaveText("Last 7 days");
    await expect(rows(page)).toHaveCount(10);
    await expect(rows(page).first()).toContainText("/pricing/0");
    await expect(page.locator("idg-event-table")).toContainText("Showing 1–10 of 23 events");
  });

  test("changes the range, the property, the page and the order, and the address with them", async ({
    page,
    context,
  }) => {
    const { backend, shop, blog } = await dashboard(page, context);
    await expect(figures(page)).toHaveCount(3);
    await page.getByLabel("Range").selectOption("24h");
    await expect(page).toHaveURL(`${BACKEND_SITE}/dashboard/?property=${shop}&range=24h`);
    await expect(page.locator("#figures-title")).toHaveText("Last 24 hours");
    await expect(figures(page).nth(1)).toHaveJSProperty("value", "230");
    await page.locator("idg-event-table").getByRole("button", { name: "Next page" }).click();
    await expect(page.locator("idg-event-table")).toContainText("Showing 11–20 of 23 events");
    await expect(rows(page).first()).toContainText("/pricing/10");
    expect(
      backend.requests.some((request) => request.search.includes("pagination%5Bpage%5D=2")),
    ).toBe(true);
    await page
      .locator("idg-event-table")
      .getByRole("button", { name: /^Event/ })
      .click();
    await expect(page.locator("idg-event-table")).toContainText("Showing 1–10 of 23 events");
    await expect(rows(page).first()).toContainText("page_view");
    await page.locator("idg-property-picker select").selectOption(blog);
    await expect(page).toHaveURL(`${BACKEND_SITE}/dashboard/?property=${blog}&range=24h`);
    await expect(rows(page)).toHaveCount(2);
    await page.reload();
    await expect(page.locator("idg-property-picker select")).toHaveValue(blog);
    await expect(page.getByLabel("Range")).toHaveValue("24h");
  });

  test("opens the property and range the address names, and the first property for one that is not the visitor's", async ({
    page,
    context,
  }) => {
    const { backend, blog, shop } = await dashboard(page, context, "?range=30d");
    await expect(page.locator("#figures-title")).toHaveText("Last 30 days");
    const stranger = backend.addProperty({
      name: "Bo's",
      domain: "bo.example.com",
      owner: "bo@example.com",
    });
    for (const [search, expected] of [
      [`?property=${blog}`, `?property=${blog}&range=7d`],
      [`?property=${stranger}&range=1y`, `?property=${shop}&range=7d`],
      ["?property=%3Cscript%3E&range=%3Cb%3E", `?property=${shop}&range=7d`],
    ] as const) {
      await openAccount(page, `/dashboard/${search}`);
      await landsOn(page, `/dashboard/${expected}`);
      await expect(figures(page)).toHaveCount(3);
    }
    expect(backend.requests.some((request) => request.path.includes(stranger))).toBe(false);
  });

  test("drops a slow answer for a range the visitor has moved on from", async ({
    page,
    context,
  }) => {
    const backend = await signedIn(context);
    const shop = backend.addProperty({ name: "Shop", domain: "shop.example.com" });
    backend.addEvents(shop, 23);
    const gate = backend.gate();
    const stale = {
      status: 200,
      body: {
        data: {
          propertyId: shop,
          range: "7d",
          visitors: { value: 999999, previous: 1, series: [999999, 0, 0, 0, 0, 0, 0] },
          pageViews: { value: 7, previous: 1, series: [1, 1, 1, 1, 1, 1, 1] },
          events: { value: 7, previous: 1, series: [1, 1, 1, 1, 1, 1, 1] },
        },
      },
    };
    backend.respond("GET", /\/summary$/, { after: gate.after, then: stale });
    await openAccount(page, "/dashboard/");
    await expect(page.locator(".dashboard-section").first()).toContainText("Loading the figures");
    await page.getByLabel("Range").selectOption("30d");
    await expect(figures(page).nth(1)).toHaveJSProperty("value", "6,900");
    gate.release();
    await expect
      .poll(() => backend.requests.filter((r) => r.path.endsWith("/summary")).length)
      .toBe(2);
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
    await expect(figures(page).nth(1)).toHaveJSProperty("value", "6,900");
    await expect(page.locator(".dashboard")).not.toContainText("999,999");
  });

  test("says when the visitor has no property to show", async ({ page, context }) => {
    await signedIn(context);
    await openAccount(page, "/dashboard/");
    await expect(page.locator(".account-empty")).toContainText("Nothing to show yet");
    await expect(page.locator(".account-empty a")).toHaveAttribute("href", "/account/properties/");
  });

  test("draws every text of a hostile backend as text, and its longest values within the page", async ({
    page,
    context,
  }) => {
    const backend = await signedIn(context);
    const shop = backend.addProperty({ name: `${MARKUP}${BIDI}`, domain: "shop.example.com" });
    backend.addEvents(shop, 12, (index) => ({
      path: `/${MARKUP}${"x".repeat(index === 0 ? 4000 : 10)}`,
      properties: {
        label: `${MARKUP}${"y".repeat(index === 0 ? 1900 : 5)}`,
        [`k${String(index)}`]: BIDI,
      },
    }));
    await page.setViewportSize({ width: 320, height: 900 });
    await openAccount(page, "/dashboard/");
    await expect(rows(page)).toHaveCount(10);
    await expect(page.locator("idg-property-picker select option:checked")).toContainText(MARKUP);
    await expect(rows(page).first()).toContainText(MARKUP);
    await expectInert(page);
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  });

  for (const [what, method, path, answer, where] of [
    [
      "the wrong shape of summary",
      "GET",
      /\/summary$/,
      { status: 200, body: { data: { propertyId: "x" } } },
      "figures",
    ],
    [
      "a summary of HTML",
      "GET",
      /\/summary$/,
      { status: 200, raw: MARKUP, contentType: "text/html" },
      "figures",
    ],
    [
      "a summary too long to be one",
      "GET",
      /\/summary$/,
      { status: 200, raw: `{"data":"${"z".repeat(20_000)}"}` },
      "figures",
    ],
    ["a dropped summary", "GET", /\/summary$/, "abort", "figures"],
    [
      "a property that is no longer the visitor's",
      "GET",
      /\/summary$/,
      { status: 404, body: { data: null } },
      "figures",
    ],
    [
      "events of the wrong shape",
      "GET",
      /^\/api\/events$/,
      { status: 200, body: { data: [{ name: MARKUP }], meta: { pagination: {} } } },
      "events",
    ],
    ["dropped events", "GET", /^\/api\/events$/, "abort", "events"],
  ] as const) {
    test(`says what went wrong after ${what}, in its own words, and recovers`, async ({
      page,
      context,
    }) => {
      const backend = await signedIn(context);
      const shop = backend.addProperty({ name: "Shop", domain: "shop.example.com" });
      backend.addEvents(shop, 3);
      backend.respond(method, path, answer);
      await openAccount(page, "/dashboard/");
      if (where === "figures") {
        const notice = page.locator(".dashboard-section .account-notice");
        await expect(notice).toContainText("The figures could not be loaded");
        await expect(notice).not.toContainText(MARKUP);
        await notice.getByRole("button", { name: "Try again" }).click();
        await expect(figures(page)).toHaveCount(3);
        await expect(rows(page)).toHaveCount(3);
      } else {
        const table = page.locator("idg-event-table");
        await expect
          .poll(() => table.evaluate((element) => (element as { error?: string }).error ?? ""))
          .toMatch(/^The server/);
        await expect(figures(page)).toHaveCount(3);
      }
      await expectInert(page);
    });
  }
});
