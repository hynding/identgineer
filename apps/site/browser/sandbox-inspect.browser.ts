import { TOKEN_NAMES } from "@identgineer/tokens";
import { TOKEN_MANIFEST } from "@identgineer/tokens/manifest";
import { expect, test } from "./fixtures";
import { test as failureTest } from "./sandbox-inspect-load-failure";
import { SANDBOX_INSPECT_TAG } from "./parts";
import {
  CLOSED,
  INSPECTING,
  INSPECTOR_SCRIPT_MARK,
  INSPECTOR_STYLESHEET,
  fragment,
  holding,
  toggle,
  watchBuildScripts,
  box,
  disclosure,
  documentBox,
  inspectingIn,
  openInspector,
  openPage,
  rows,
  saidLook,
  shownGroups,
  shownValues,
} from "./sandbox-inspect-page";
import { expectedTokens, type Look } from "./token-expectations";

// The sandbox's token inspector: a disclosure under the workbench, closed until opened, that lists
// every token of the tokens package with the value it has in the look the preview is shown in.

const TAG = { tag: SANDBOX_INSPECT_TAG };

/** Looks that differ in every axis, three of them and then some, each in both schemes. */
const LOOKS: readonly Omit<Look, "scheme">[] = [
  { theme: "aurora", design: "flat", layout: "top-bar", ux: "comfortable" },
  { theme: "ember", design: "glass", layout: "bento", ux: "focus" },
  { theme: "graphite", design: "brutalist", layout: "dashboard", ux: "compact" },
  { theme: "paper", design: "editorial", layout: "magazine", ux: "calm" },
  { theme: "terminal", design: "pixel", layout: "side-rail", ux: "power" },
  { theme: "citrus", design: "soft", layout: "split-hero", ux: "playful" },
  { theme: "tidal", design: "elevated", layout: "centered", ux: "spacious" },
  { theme: "orchid", design: "outline", layout: "immersive", ux: "guided" },
];

test.describe("the token inspector's list", () => {
  test(
    "has a heading, and a disclosure that is closed, with no panel in it, until it is opened",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      await expect(page.getByRole("heading", { name: "Tokens", exact: true })).toBeVisible();
      await expect(disclosure(page)).not.toHaveAttribute("open", "");
      await expect(page.getByText("Token inspector", { exact: true })).toBeVisible();
      await expect(page.locator("site-sandbox-inspector")).toHaveCount(0);
      await expect(box(page)).toHaveCount(0);
    },
  );

  test(
    "lists every token the tokens package defines, once, in the groups its sources make, and counts them",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      const groups = await shownGroups(page);
      expect(groups).toEqual(
        TOKEN_MANIFEST.map((group) => ({
          label: group.label,
          names: group.tokens.map((token) => token.name),
        })),
      );
      const names = groups.flatMap((group) => group.names);
      expect([...names].sort()).toEqual([...TOKEN_NAMES].sort());
      expect(names.length).toBe(140);
      await expect(
        page.getByText(
          `${String(TOKEN_NAMES.length)} of ${String(TOKEN_NAMES.length)} tokens shown`,
        ),
      ).toBeVisible();
    },
  );

  for (const look of LOOKS) {
    for (const scheme of ["light", "dark"] as const) {
      test(
        `shows the value each token has in ${look.theme}, ${look.design}, ${look.layout}, ${look.ux}, ${scheme}, as the tokens' stylesheets give it`,
        TAG,
        async ({ page }) => {
          const expected = expectedTokens({ ...look, scheme });
          await openInspector(page, inspectingIn({ ...look, scheme }));
          expect(await shownValues(page)).toEqual(
            Object.fromEntries(TOKEN_NAMES.map((name) => [name, expected.get(name)])),
          );
        },
      );
    }
  }
});

test.describe("the token inspector on request", () => {
  test(
    "asks for neither its script nor its stylesheet until it is opened, and for each once",
    TAG,
    async ({ page }) => {
      const scripts = watchBuildScripts(page);
      const sheets: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === INSPECTOR_STYLESHEET) sheets.push(request.url());
      });
      await openPage(page, CLOSED);
      await page.waitForLoadState("networkidle");
      expect(scripts.size).toBeGreaterThan(0);
      expect(holding(scripts, INSPECTOR_SCRIPT_MARK)).toEqual([]);
      expect(sheets).toEqual([]);
      const atLoad = new Set(scripts.keys());

      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      await expect.poll(() => holding(scripts, INSPECTOR_SCRIPT_MARK).length).toBeGreaterThan(0);
      const arrivedAfter = [...scripts.keys()].filter((name) => !atLoad.has(name));
      expect(
        holding(scripts, INSPECTOR_SCRIPT_MARK).every((name) => arrivedAfter.includes(name)),
      ).toBe(true);
      expect(sheets).toHaveLength(1);

      // Closed and opened again, it asks for nothing more.
      await toggle(page).click();
      await expect(box(page)).toHaveCount(0);
      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      expect(sheets).toHaveLength(1);
      expect([...scripts.keys()].filter((name) => !atLoad.has(name))).toEqual(arrivedAfter);
    },
  );

  test(
    "is not linked in the page's head, and its rules are not in the sandbox's stylesheet",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      const linked = await page.evaluate(() =>
        [...document.querySelectorAll('link[rel="stylesheet"]')].map((link) =>
          link.getAttribute("href"),
        ),
      );
      expect(linked).not.toContain(INSPECTOR_STYLESHEET);
      const sandbox = await (await page.request.get("/assets/sandbox.css")).text();
      expect(sandbox).not.toContain("inspect-row");
      expect(await (await page.request.get(INSPECTOR_STYLESHEET)).text()).toContain("inspect-row");
    },
  );

  test(
    "draws a box of one size the moment it is opened, before its script and stylesheet have come, and keeps it",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(`**${INSPECTOR_STYLESHEET}`, async (route) => {
        await held;
        await route.continue();
      });
      await toggle(page).click();
      await expect(box(page)).toBeVisible();
      const before = await documentBox(box(page));
      expect(before.height).toBeGreaterThan(300);
      release();
      await expect(rows(page).first()).toBeVisible();
      const after = await documentBox(box(page));
      expect(after).toEqual(before);
    },
  );
});

failureTest.describe("the token inspector's stylesheet", () => {
  failureTest(
    "says so, and tries again when it is opened again, where it cannot be fetched",
    TAG,
    async ({ page, problems }) => {
      await openPage(page, CLOSED);
      let refuse = true;
      await page.route(`**${INSPECTOR_STYLESHEET}`, async (route) => {
        if (refuse) await route.abort("connectionrefused");
        else await route.continue();
      });
      await toggle(page).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "styles could not be loaded" }),
      ).toBeVisible();
      await expect(rows(page)).toHaveCount(0);
      refuse = false;
      await toggle(page).click();
      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      await expect(
        page.getByRole("alert").filter({ hasText: "styles could not be loaded" }),
      ).toHaveCount(0);
      expect(problems).toEqual([]);
    },
  );
});

test.describe("the token inspector in the address", () => {
  test(
    "writes inspect=1 when it is opened, and takes it away when it is closed, changing nothing else",
    TAG,
    async ({ page }) => {
      await openPage(page, `${CLOSED}&preview.theme=ember&preview.width=390`);
      const closed = fragment(page);
      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      expect(fragment(page)).toBe(`${closed}&inspect=1`);
      await toggle(page).click();
      await expect(box(page)).toHaveCount(0);
      expect(fragment(page)).toBe(closed);
    },
  );

  test("does not write the filter's text in the address", TAG, async ({ page }) => {
    await openInspector(page);
    const before = fragment(page);
    await page.getByLabel("Filter by name").fill("color-bg");
    await expect(page.getByText("2 of 140 tokens shown")).toBeVisible();
    expect(fragment(page)).toBe(before);
  });

  test(
    "is open at load where the address says inspect=1, and shows its tokens",
    TAG,
    async ({ page }) => {
      await openInspector(page, INSPECTING);
      await expect(disclosure(page)).toHaveAttribute("open", "");
      expect(await rows(page).count()).toBe(TOKEN_NAMES.length);
    },
  );

  test(
    "is closed, and says a setting was not used, for every spelling of it that is not exactly 1",
    TAG,
    async ({ page }) => {
      for (const spelling of ["true", "0", "", "01", "yes"]) {
        await openPage(page, `${CLOSED}&inspect=${spelling}`);
        await expect(disclosure(page)).not.toHaveAttribute("open", "");
        await expect(
          page.getByText("1 setting in the address could not be used and was left out."),
        ).toBeVisible();
        await expect(box(page)).toHaveCount(0);
      }
    },
  );

  test(
    "opens and closes as the address changes, as it does for the rest of the state",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      await page.evaluate(
        (address) => {
          window.location.hash = address;
        },
        INSPECTING.slice(INSPECTING.indexOf("#")),
      );
      await expect(rows(page).first()).toBeVisible();
      await expect(disclosure(page)).toHaveAttribute("open", "");
      await page.evaluate(
        (address) => {
          window.location.hash = address;
        },
        CLOSED.slice(CLOSED.indexOf("#")),
      );
      await expect(box(page)).toHaveCount(0);
      await expect(disclosure(page)).not.toHaveAttribute("open", "");
    },
  );

  test(
    "stays open, and in the address, as another component is tried and as the first starts again",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      await page.getByRole("button", { name: "Try idg-badge", exact: true }).click();
      await expect(page.getByRole("heading", { name: /idg-badge/ }).first()).toBeVisible();
      await expect(disclosure(page)).toHaveAttribute("open", "");
      expect(fragment(page)).toContain("component=idg-badge");
      expect(fragment(page)).toContain("inspect=1");
      await expect(rows(page).first()).toBeVisible();
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(disclosure(page)).toHaveAttribute("open", "");
      expect(fragment(page)).toContain("inspect=1");
    },
  );

  test(
    "is not a message to the frame: opening and closing it asks the frame to draw and measure nothing",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
      const frame = page.frames().find((candidate) => candidate.url().endsWith("/sandbox/frame/"));
      expect(frame).toBeDefined();
      await frame?.evaluate(() => {
        const heard: unknown[] = [];
        Object.assign(window, { heard });
        window.addEventListener("message", (event) => heard.push(event.data));
      });
      const stage = await documentBox(page.locator(".sandbox-stage"));
      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      await toggle(page).click();
      await expect(box(page)).toHaveCount(0);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
      );
      expect(
        await frame?.evaluate(() => (window as unknown as { heard: unknown[] }).heard),
      ).toEqual([]);
      expect(await documentBox(page.locator(".sandbox-stage"))).toEqual(stage);
    },
  );
});
