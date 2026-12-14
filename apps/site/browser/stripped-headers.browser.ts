import { test as base, type BrowserContext, type Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";
import { watchPolicyViolations } from "./policy-violations";

/** An origin the site never names, which nothing may load from or frame. */
const ELSEWHERE = "https://elsewhere.example";

/**
 * Serves the site as a host that sends none of its headers would: each response with its type
 * alone, so the only policy a page has is the one it states in its own markup. `change` may
 * change a page's markup on the way, as an injection into it would.
 */
async function withoutHeaders(
  context: BrowserContext,
  origin: string,
  change: (html: string) => string = (html) => html,
): Promise<string[]> {
  const elsewhere: string[] = [];
  await context.route("**/*", async (route, request) => {
    if (new URL(request.url()).origin !== origin) {
      elsewhere.push(request.url());
      await route.abort();
      return;
    }
    const response = await route.fetch();
    const type = response.headers()["content-type"] ?? "application/octet-stream";
    const body = type.startsWith("text/html")
      ? change(await response.text())
      : await response.body();
    await route.fulfill({ status: response.status(), headers: { "content-type": type }, body });
  });
  return elsewhere;
}

/** A page's markup with `markup` at the end of its body, once. */
function injected(markup: string): (html: string) => string {
  return (html) => {
    const parts = html.split("</body>");
    if (parts.length !== 2) throw new Error("The page does not end its body once");
    return parts.join(`${markup}</body>`);
  };
}

/** Each request of the page to `ELSEWHERE`, with why it failed: `csp` where a policy refused it. */
function requestsElsewhere(page: Page): string[] {
  const failed: string[] = [];
  page.on("requestfailed", (request) => {
    if (new URL(request.url()).origin === ELSEWHERE) {
      failed.push(`${request.url()} ${request.failure()?.errorText ?? ""}`);
    }
  });
  return failed;
}

// A test's page may still be loading when it ends; its requests are then dropped, not answered.
for (const suite of [test, base]) {
  suite.afterEach(async ({ context }) => {
    await context.unrouteAll({ behavior: "ignoreErrors" });
  });
}

test.describe("a page served without the site's headers", () => {
  for (const { path, component } of [
    { path: "/", component: "site-home" },
    { path: "/docs/", component: "site-content-page" },
    { path: "/sandbox/brand/", component: "site-brand-demo-page" },
  ]) {
    test(`hydrates ${path} under the policy it states, with nothing refused`, async ({
      page,
      context,
      baseURL,
    }) => {
      await withoutHeaders(context, new URL(baseURL ?? "http://invalid").origin);
      const response = await page.goto(path);
      expect(response?.headers()["content-security-policy"]).toBeUndefined();
      await hydrated(page, component);
    });
  }
});

const bare = base.extend<{ violations: Awaited<ReturnType<typeof watchPolicyViolations>> }>({
  violations: async ({ page }, use) => {
    await use(await watchPolicyViolations(page));
  },
});

bare.describe("a page served without the site's headers, with markup injected into it", () => {
  bare(
    "runs the sandbox's mark, which the page's statement allows by its hash, and nothing is refused",
    async ({ page, context, baseURL, violations }) => {
      // The preview frame runs in an opaque origin and may only load the client build with the
      // header that lets it read the site's files, so on such a host its previews are not drawn: no
      // policy refuses them, but the browser does, which this test does not watch.
      await withoutHeaders(context, new URL(baseURL ?? "http://invalid").origin);
      await page.goto("/sandbox/#component=idg-button&v=1&compare=1");
      await expect(page.locator("html")).toHaveAttribute("data-sandbox-compare", "");
      expect(violations).toEqual([]);
    },
  );

  bare("refuses an inline script", async ({ page, context, baseURL, violations }) => {
    await withoutHeaders(
      context,
      new URL(baseURL ?? "http://invalid").origin,
      injected('<script>document.documentElement.setAttribute("data-injected","")</script>'),
    );
    await page.goto("/");
    await expect
      .poll(() => violations.map(({ directive }) => directive))
      .toEqual(["script-src-elem"]);
    expect(await page.locator("html").getAttribute("data-injected")).toBeNull();
  });

  bare(
    "refuses a script of another origin before it is asked for",
    async ({ page, context, baseURL, violations }) => {
      const failed = requestsElsewhere(page);
      const reached = await withoutHeaders(
        context,
        new URL(baseURL ?? "http://invalid").origin,
        injected(`<script src="${ELSEWHERE}/x.js"></script>`),
      );
      await page.goto("/");
      await expect
        .poll(() => violations.map(({ directive, blocked }) => `${directive} ${blocked}`))
        .toEqual([`script-src-elem ${ELSEWHERE}/x.js`]);
      await expect.poll(() => failed).toEqual([`${ELSEWHERE}/x.js csp`]);
      expect(reached).toEqual([]);
    },
  );

  bare(
    "refuses a frame of another origin before it is asked for",
    async ({ page, context, baseURL, violations }) => {
      const failed = requestsElsewhere(page);
      const reached = await withoutHeaders(
        context,
        new URL(baseURL ?? "http://invalid").origin,
        injected(`<iframe src="${ELSEWHERE}/"></iframe>`),
      );
      await page.goto("/");
      // A refused frame is reported by its origin alone.
      await expect
        .poll(() => violations.map(({ directive, blocked }) => `${directive} ${blocked}`))
        .toEqual([`frame-src ${ELSEWHERE}`]);
      expect(failed.every((request) => request.endsWith(" csp"))).toBe(true);
      expect(reached).toEqual([]);
    },
  );
});
