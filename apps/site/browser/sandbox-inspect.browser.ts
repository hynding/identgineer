import type { Page } from "@playwright/test";
import { TOKEN_NAMES } from "@identgineer/tokens";
import { TOKEN_MANIFEST } from "@identgineer/tokens/manifest";
import { expect, test } from "./fixtures";
import { measured, openSandbox, revealBar } from "./sandbox-page";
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
  RESOLVABLE,
  writtenValues,
} from "./sandbox-inspect-page";
import { readableColours } from "../src/sandbox/inspector/readable-colours";
import { expectedTokens, type Look } from "./token-expectations";
import { watchPage } from "./watch-page";

// The sandbox's token inspector: a disclosure at the end of the page, closed until opened, that lists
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
          expect(await writtenValues(page, { ...look, scheme })).toEqual(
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
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => {
              resolve(true);
            });
          }),
      );
      expect(
        await frame?.evaluate(() => (window as unknown as { heard: unknown[] }).heard),
      ).toEqual([]);
      expect(await documentBox(page.locator(".sandbox-stage"))).toEqual(stage);
    },
  );
});

const filterField = (page: Page) => page.getByLabel("Filter by name");

test.describe("the token inspector's filter", () => {
  test(
    "keeps the tokens whose name has every word of the text in it, whatever the case, and counts them",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      await filterField(page).fill("COLOR  Bg");
      const expected = TOKEN_NAMES.filter((name) => name.includes("color") && name.includes("bg"));
      expect(expected).toEqual(["--idg-color-bg", "--idg-color-bg-subtle"]);
      await expect(page.getByText("2 of 140 tokens shown")).toBeVisible();
      expect(await shownGroups(page)).toEqual([{ label: "Colour", names: expected }]);
    },
  );

  test("takes a pasted var( ) as the name inside it", TAG, async ({ page }) => {
    await openInspector(page);
    await filterField(page).fill("var(--idg-color-text)");
    const expected = TOKEN_NAMES.filter((name) => name.includes("--idg-color-text"));
    expect(expected.length).toBeGreaterThan(1);
    await expect(page.getByText(`${String(expected.length)} of 140 tokens shown`)).toBeVisible();
    expect((await shownGroups(page)).flatMap((group) => group.names)).toEqual(expected);
  });

  test(
    "says when no token matches, and shows every token again when the text is cleared",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      await filterField(page).fill("no-such-token");
      await expect(page.getByText("0 of 140 tokens shown")).toBeVisible();
      await expect(
        page.getByText("No token has a name with every word of the filter in it."),
      ).toBeVisible();
      expect(await shownGroups(page)).toEqual([]);
      await filterField(page).fill("");
      await expect(page.getByText("140 of 140 tokens shown")).toBeVisible();
      expect(await rows(page).count()).toBe(140);
    },
  );

  test(
    "takes what is typed as text and nothing else: markup, a pattern and a quote draw nothing and break nothing",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      const hostile = [
        "<img src=x onerror=alert(1)>",
        "(.*)",
        "[",
        "\\",
        "\"'`${1+1}",
        "<script>window.pwned=1</script>",
      ];
      for (const text of hostile) {
        await filterField(page).fill(text);
        await expect(page.getByText("0 of 140 tokens shown")).toBeVisible();
        expect(await box(page).locator("img, script").count()).toBe(0);
      }
      expect(await page.evaluate(() => "pwned" in window)).toBe(false);
      await expect(filterField(page)).toHaveValue(hostile.at(-1) ?? "");
    },
  );

  test(
    "stays as it is while the preview's look changes, and the values under it follow",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      await filterField(page).fill("elevation");
      await page.evaluate(() => {
        window.location.hash =
          "#v=1&component=idg-button&preview.theme=ember&preview.design=glass&preview.scheme=dark&inspect=1";
      });
      const expected = expectedTokens({
        theme: "ember",
        design: "glass",
        layout: "top-bar",
        ux: "comfortable",
        scheme: "dark",
      });
      await expect
        .poll(() =>
          writtenValues(page, {
            theme: "ember",
            design: "glass",
            layout: "top-bar",
            ux: "comfortable",
            scheme: "dark",
          }),
        )
        .toEqual({
          "--idg-elevation-sm": expected.get("--idg-elevation-sm"),
          "--idg-elevation-md": expected.get("--idg-elevation-md"),
          "--idg-elevation-lg": expected.get("--idg-elevation-lg"),
        });
    },
  );
});

test.describe("copying a token's name", () => {
  test(
    "copies var(--idg-…) on a press and says so, and touches the clipboard at no other time",
    TAG,
    async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await openPage(page, CLOSED);
      await page.evaluate(() => navigator.clipboard.writeText("untouched"));
      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      await filterField(page).fill("color-bg");
      await filterField(page).press("Enter");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("untouched");
      await page
        .getByRole("button", { name: "Copy the name --idg-color-bg-subtle as var()" })
        .click();
      await expect(page.getByRole("status").filter({ hasText: "Copied" })).toHaveText(
        "Copied var(--idg-color-bg-subtle)",
      );
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        "var(--idg-color-bg-subtle)",
      );
      await page.getByRole("button", { name: "Copy the name --idg-color-bg as var()" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Copied" })).toHaveText(
        "Copied var(--idg-color-bg)",
      );
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("var(--idg-color-bg)");
    },
  );

  test("gives each of the tokens a button of its own, named for it", TAG, async ({ page }) => {
    await openInspector(page);
    const names = await box(page)
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((button) => button.textContent.trim()));
    expect([...names].sort()).toEqual(
      TOKEN_NAMES.map((name) => `Copy the name ${name} as var()`).sort(),
    );
  });

  for (const [what, clipboard] of [
    ["is missing", "missing"],
    ["refuses", "refusing"],
  ] as const) {
    test(
      `selects the name and says to copy it by hand where the clipboard ${what}`,
      TAG,
      async ({ page }) => {
        await page.addInitScript((kind) => {
          Object.defineProperty(navigator, "clipboard", {
            value:
              kind === "missing"
                ? undefined
                : { writeText: () => Promise.reject(new DOMException("no", "NotAllowedError")) },
            configurable: true,
          });
        }, clipboard);
        await openInspector(page);
        await filterField(page).fill("--idg-motion-easing");
        await page
          .getByRole("button", { name: "Copy the name --idg-motion-easing-emphasized as var()" })
          .click();
        await expect(
          page.getByRole("status").filter({ hasText: "Copying is not available here" }),
        ).toHaveText("Copying is not available here, so the name is selected: copy it by hand.");
        expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
          "--idg-motion-easing-emphasized",
        );
      },
    );
  }
});

test.describe("what the token inspector follows", () => {
  const DEFAULTS = { theme: "aurora", design: "flat", layout: "top-bar", ux: "comfortable" };

  test(
    "says which combination its values are those of, as the page and the preview have set them",
    TAG,
    async ({ page }) => {
      await openInspector(page, `${CLOSED}&inspect=1`);
      expect(await saidLook(page)).toBe(
        "Values in the preview's look: theme Aurora, design Flat, layout Top bar, UX mode Comfortable, scheme as the system sets it.",
      );
      await openInspector(
        page,
        inspectingIn({
          theme: "ember",
          design: "glass",
          layout: "bento",
          ux: "focus",
          scheme: "dark",
        }),
      );
      expect(await saidLook(page)).toBe(
        "Values in the preview's look: theme Ember, design Glass, layout Bento, UX mode Focus, scheme dark.",
      );
    },
  );

  test(
    "follows the bar's choices as they are made, and the page again after Follow the page",
    TAG,
    async ({ page }) => {
      await openInspector(page, `${CLOSED}&preview.scheme=light&inspect=1`);
      const lookOf = (look: Partial<Look>): Look => ({ ...DEFAULTS, scheme: "light", ...look });
      const values = (look: Partial<Look>) =>
        Object.fromEntries(
          TOKEN_NAMES.map((name) => [name, expectedTokens(lookOf(look)).get(name)]),
        );
      const written = (look: Partial<Look>) => writtenValues(page, lookOf(look));
      expect(await written({})).toEqual(values({}));
      await revealBar(page);
      await page
        .getByRole("combobox", { name: "Preview theme", exact: true })
        .selectOption("tidal");
      await expect.poll(() => written({ theme: "tidal" })).toEqual(values({ theme: "tidal" }));
      await page
        .getByRole("combobox", { name: "Preview design", exact: true })
        .selectOption("brutalist");
      await expect
        .poll(() => written({ theme: "tidal", design: "brutalist" }))
        .toEqual(values({ theme: "tidal", design: "brutalist" }));
      await expect(page.locator(".inspect-look")).toContainText(
        "theme Tidal, design Brutalist, layout Top bar",
      );
      await page
        .getByRole("button", {
          name: "Follow the page in every choice of the preview",
          exact: true,
        })
        .click();
      await expect.poll(() => saidLook(page)).toContain("theme Aurora, design Flat");
      expect(fragment(page)).toBe("#v=1&component=idg-button&inspect=1");
    },
  );

  test(
    "follows the page's own look where the preview does not set it, and leaves the axes the preview sets alone",
    TAG,
    async ({ page }) => {
      await openInspector(page, `${CLOSED}&preview.design=glass&inspect=1`);
      await page.evaluate(() => {
        const root = document.documentElement;
        root.setAttribute("data-theme", "ember");
        root.setAttribute("data-ux", "compact");
        root.setAttribute("data-design", "pixel");
        root.setAttribute("data-scheme", "dark");
      });
      const expected = expectedTokens({
        theme: "ember",
        design: "glass",
        layout: "top-bar",
        ux: "compact",
        scheme: "dark",
      });
      await expect
        .poll(() =>
          writtenValues(page, {
            theme: "ember",
            design: "glass",
            layout: "top-bar",
            ux: "compact",
            scheme: "dark",
          }),
        )
        .toEqual(Object.fromEntries(TOKEN_NAMES.map((name) => [name, expected.get(name)])));
      expect(await saidLook(page)).toBe(
        "Values in the preview's look: theme Ember, design Glass, layout Top bar, UX mode Compact, scheme dark.",
      );
    },
  );

  test(
    "follows the visitor's own colour scheme where the preview's scheme is the system's, as it changes",
    TAG,
    async ({ page }) => {
      await page.emulateMedia({ colorScheme: "dark" });
      await openInspector(page, `${CLOSED}&preview.theme=graphite&inspect=1`);
      const lookOf = (scheme: "light" | "dark"): Look => ({
        ...DEFAULTS,
        theme: "graphite",
        scheme,
      });
      const values = (scheme: "light" | "dark") => {
        const expected = expectedTokens(lookOf(scheme));
        return Object.fromEntries(TOKEN_NAMES.map((name) => [name, expected.get(name)]));
      };
      const written = (scheme: "light" | "dark") => writtenValues(page, lookOf(scheme));
      expect(await written("dark")).toEqual(values("dark"));
      await page.emulateMedia({ colorScheme: "light" });
      await expect.poll(() => written("light")).toEqual(values("light"));
      await page.emulateMedia({ colorScheme: "dark" });
      await expect.poll(() => written("dark")).toEqual(values("dark"));
    },
  );
});

test.describe("what the token inspector leaves alone", () => {
  test(
    "puts nothing in the page's own root or the frame's, and no probe is left in the page",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
      const frame = page.frames().find((candidate) => candidate.url().endsWith("/sandbox/frame/"));
      const rootOf = () =>
        document.documentElement.outerHTML.slice(
          0,
          document.documentElement.outerHTML.indexOf(">"),
        );
      const looks = () =>
        document.querySelectorAll(
          "[data-theme], [data-design], [data-layout], [data-ux], [data-scheme]",
        ).length;
      const before = [
        await page.evaluate(rootOf),
        await frame?.evaluate(rootOf),
        await page.evaluate(looks),
      ];
      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      await page.getByLabel("Filter by name").fill("color");
      await page.getByRole("button", { name: "Copy the name --idg-color-bg as var()" }).click();
      expect([
        await page.evaluate(rootOf),
        await frame?.evaluate(rootOf),
        await page.evaluate(looks),
      ]).toEqual(before);
    },
  );
});

test.describe("the swatches", () => {
  test(
    "are drawn for each colour and gradient and no other token, from a custom property the script sets",
    TAG,
    async ({ page }) => {
      await openInspector(
        page,
        inspectingIn({
          theme: "ember",
          design: "glass",
          layout: "top-bar",
          ux: "comfortable",
          scheme: "dark",
        }),
      );
      const swatched: string[] = [];
      for (const group of TOKEN_MANIFEST) {
        for (const token of group.tokens) {
          if ("kind" in token && token.kind !== "shadow") swatched.push(token.name);
        }
      }
      expect(swatched.length).toBeGreaterThan(30);
      const seen = await page.evaluate(() =>
        [...document.querySelectorAll(".inspect-row")].map((row) => {
          const swatch = row.querySelector<HTMLElement>(".inspect-swatch");
          return {
            name: row.querySelector("dt")?.textContent ?? "",
            value: row.querySelector(".inspect-value code")?.textContent ?? "",
            swatch: swatch === null ? null : swatch.style.getPropertyValue("--inspect-swatch"),
            properties: swatch === null ? 0 : swatch.style.length,
            hidden: swatch?.getAttribute("aria-hidden"),
          };
        }),
      );
      expect(
        seen
          .filter((row) => row.swatch !== null)
          .map((row) => row.name)
          .sort(),
      ).toEqual([...swatched].sort());
      for (const row of seen.filter((candidate) => candidate.swatch !== null)) {
        expect(row, row.name).toMatchObject({ swatch: row.value, properties: 1, hidden: "true" });
      }
    },
  );

  test("are painted the colour the value names", TAG, async ({ page }) => {
    await openInspector(
      page,
      inspectingIn({
        theme: "ember",
        design: "glass",
        layout: "top-bar",
        ux: "comfortable",
        scheme: "dark",
      }),
    );
    const wrong = await page.evaluate(() => {
      const wrong: string[] = [];
      const reference = document.createElement("span");
      document.body.append(reference);
      for (const row of document.querySelectorAll(".inspect-row")) {
        const swatch = row.querySelector<HTMLElement>(".inspect-swatch");
        if (swatch === null) continue;
        const value = row.querySelector(".inspect-value code")?.textContent ?? "";
        const name = row.querySelector("dt")?.textContent ?? "";
        const painted = getComputedStyle(swatch);
        reference.style.cssText = "";
        reference.style.background = value;
        const wanted = getComputedStyle(reference);
        if (
          painted.backgroundColor !== wanted.backgroundColor ||
          painted.backgroundImage !== wanted.backgroundImage
        ) {
          wrong.push(`${name}: ${painted.backgroundColor} ${painted.backgroundImage} for ${value}`);
        }
      }
      reference.remove();
      return wrong;
    });
    expect(wrong).toEqual([]);
  });

  test(
    "are the only element of the inspector with a style attribute, and the page as served has none in it",
    TAG,
    async ({ page }) => {
      const served = await (await page.request.get("/sandbox/")).text();
      const section = served.slice(served.indexOf('class="sandbox-inspect"'));
      expect(section.slice(0, section.indexOf("</section>")).includes("style=")).toBe(false);
      await openInspector(page);
      const styled = await page.evaluate(() =>
        [...document.querySelectorAll(".sandbox-inspect [style]")].map(
          (element) => element.className,
        ),
      );
      expect(styled.length).toBeGreaterThan(0);
      expect(new Set(styled)).toEqual(new Set(["inspect-swatch"]));
    },
  );
});

/** Starts recording the layout shifts of the whole page, from its first paint, in `window.shifts`. */
async function recordShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const shifts: RecordedShift[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
          sources?: { previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[];
        };
        if (shift.hadRecentInput) continue;
        shifts.push({
          value: shift.value,
          ranges: (shift.sources ?? []).flatMap(({ previousRect, currentRect }) =>
            [previousRect, currentRect]
              .filter(({ height }) => height > 0)
              .map(({ top, bottom }) => ({ top, bottom })),
          ),
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

interface RecordedShift {
  value: number;
  ranges: { top: number; bottom: number }[];
}

/**
 * The recorded shifts that touch the inspector's section, before or after the shift. The page has
 * hydration shifts of its own, now and then and with no inspector in the address, higher up the
 * page and in its fixed bar; none of those is the inspector's to answer for.
 */
async function shiftsInInspector(page: Page): Promise<RecordedShift[]> {
  return page.evaluate(() => {
    const section = document.querySelector(".sandbox-inspect")?.getBoundingClientRect();
    if (section === undefined) throw new Error("the page has no inspector section");
    const shifts = (window as unknown as { shifts: RecordedShift[] }).shifts;
    return shifts.filter(({ ranges }) =>
      ranges.some(({ top, bottom }) => top < section.bottom && bottom > section.top),
    );
  });
}

const WINDOWS = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;

test.describe("the token inspector moves nothing", () => {
  for (const size of WINDOWS) {
    test(
      `above it as it is opened and closed, at ${String(size.width)}x${String(size.height)}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize(size);
        await openSandbox(page);
        await measured(page);
        await page.waitForTimeout(1_000);
        const above = () =>
          page.evaluate(() => {
            const details = document.querySelector("details.sandbox-inspect-body");
            const boxes: number[][] = [];
            let held = 0;
            const heldToWindow = (element: Element) => {
              for (let up: Element | null = element; up; up = up.parentElement) {
                if (["fixed", "sticky"].includes(getComputedStyle(up).position)) return true;
              }
              return false;
            };
            const measure = (element: Element, fixed: boolean) => {
              const { left, top, width, height } = element.getBoundingClientRect();
              // What the window holds (the site's bar) is measured where the window has it, and the
              // rest where the page has it.
              boxes.push(
                fixed ? [left, top, width, height] : [left + scrollX, top + scrollY, width, height],
              );
              if (fixed) held += 1;
            };
            for (const element of document.querySelectorAll("body *")) {
              if (details === null) continue;
              // The shell draws its bar in its own shadow root: what is held to the window in it,
              // wherever it is, is measured too.
              for (const inside of element.shadowRoot?.querySelectorAll("*") ?? []) {
                if (heldToWindow(inside)) measure(inside, true);
              }
              if (element.contains(details)) continue;
              if (!(element.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING))
                continue;
              measure(element, heldToWindow(element));
            }
            // Something is held to the window, the site's bar at least, and was measured.
            boxes.push([held, 0, 0, 0]);
            return boxes;
          });
        // Measured where the page is scrolled to when the panel is pressed, so that anything fixed
        // to the window is where it will be in both measures.
        await toggle(page).scrollIntoViewIfNeeded();
        const scrolled = await page.evaluate(() => window.scrollY);
        const closed = await above();
        expect(closed.length).toBeGreaterThan(200);
        expect(closed.at(-1)?.[0]).toBeGreaterThan(0);
        // The press itself, so that the test's own scrolling to a control does not move the page.
        await toggle(page).dispatchEvent("click");
        await expect(rows(page).first()).toBeVisible();
        expect(await above()).toEqual(closed);
        expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
        await page.getByLabel("Filter by name").fill("color");
        expect(await above()).toEqual(closed);
        await toggle(page).click();
        await expect(box(page)).toHaveCount(0);
        expect(await above()).toEqual(closed);
      },
    );
  }

  test(
    "a box of the same size is there whether it holds the loading words, the tokens or the few that a filter keeps",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openPage(page, INSPECTING);
      const full = await documentBox(box(page));
      await page.getByLabel("Filter by name").fill("color-bg");
      expect(await documentBox(box(page))).toEqual(full);
      await page.getByLabel("Filter by name").fill("nothing-like-this");
      expect(await documentBox(box(page))).toEqual(full);
    },
  );

  for (const size of [...WINDOWS, { width: 1440, height: 0 }]) {
    test(
      `in layout, with inspect=1 in the address, at ${String(size.width)}${size.height === 0 ? " as tall as the page down to the inspector's own row" : `x${String(size.height)}`}`,
      TAG,
      async ({ page }) => {
        test.setTimeout(60_000);
        await recordShifts(page);
        if (size.height === 0) {
          // A window that shows the whole of the page down to the inspector's row, and no more.
          await page.setViewportSize({ width: size.width, height: 900 });
          await openPage(page, CLOSED);
          const row = await documentBox(toggle(page));
          const footer = await documentBox(page.locator("footer").last());
          expect(row.y + row.height).toBeLessThan(footer.y);
          await page.setViewportSize({
            width: size.width,
            height: Math.floor(row.y + row.height + 8),
          });
        } else await page.setViewportSize(size);
        await openPage(page, INSPECTING);
        await expect(rows(page).first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        await expect(page.locator(".sandbox-stage")).toHaveClass(/is-shown/);
        await page.waitForTimeout(500);
        expect(await shiftsInInspector(page)).toEqual([]);
      },
    );
  }

  test(
    "at load: the closed panel is drawn at the size it has once the page has hydrated, and hydration moves nothing in it",
    TAG,
    async ({ page, browser, baseURL }) => {
      const viewport = { width: 390, height: 844 };
      const measures = () =>
        [".sandbox-inspect", ".sandbox-inspect-body", ".sandbox-inspect-body > summary"].map(
          (selector) => {
            const { width, height } = document.querySelector(selector)?.getBoundingClientRect() ?? {
              width: 0,
              height: 0,
            };
            return [selector, width, height];
          },
        );
      const plain = await browser.newContext({ viewport, baseURL });
      const served = await plain.newPage();
      const servedProblems = await watchPage(served, baseURL ?? "http://invalid");
      await served.route(/\.js(\?|$)/, (route) => route.abort());
      await served.goto(CLOSED);
      await served.waitForTimeout(500);
      const before = await served.evaluate(measures);
      await plain.close();
      // The two scripts it loads, the head script and the client build's entry, are refused.
      expect(servedProblems).toEqual(
        Array.from({ length: 2 }, () => "console error: Failed to load resource: net::ERR_FAILED"),
      );
      await page.setViewportSize(viewport);
      await recordShifts(page);
      await openPage(page, CLOSED);
      await page.waitForTimeout(500);
      expect(before[0]?.[2]).toBeGreaterThan(0);
      expect(await page.evaluate(measures)).toEqual(before);
      expect(await shiftsInInspector(page)).toEqual([]);
    },
  );
});

test.describe("the token inspector's resolved values", () => {
  // The preview's scheme, and the site's own the other way, so that a probe that took the site's
  // scheme, or the visitor's, would resolve `light-dark()` to the wrong one of its two colours.
  const RESOLVING: readonly Omit<Look, "scheme">[] = [
    { theme: "ember", design: "glass", layout: "top-bar", ux: "comfortable" },
    { theme: "citrus", design: "soft", layout: "bento", ux: "focus" },
    { theme: "graphite", design: "brutalist", layout: "dashboard", ux: "compact" },
    { theme: "tidal", design: "elevated", layout: "centered", ux: "spacious" },
  ];
  for (const look of RESOLVING) {
    for (const scheme of ["light", "dark"] as const) {
      test(
        `are what the frame's own document makes of each colour, shadow and gradient in ${look.theme}, ${look.design}, ${scheme}, with the site's own scheme the other way`,
        TAG,
        async ({ page }) => {
          test.setTimeout(60_000);
          const other = scheme === "dark" ? "light" : "dark";
          await page.emulateMedia({ colorScheme: other });
          await openInspector(
            page,
            inspectingIn({ ...look, scheme }).replace(
              "/sandbox/#",
              `/sandbox/?idg-scheme=${other}#`,
            ),
          );
          const frame = page
            .frames()
            .find((candidate) => candidate.url().endsWith("/sandbox/frame/"));
          expect(frame).toBeDefined();
          await expect
            .poll(() => frame?.evaluate(() => document.documentElement.getAttribute("data-scheme")))
            .toBe(scheme);
          await expect
            .poll(() => frame?.evaluate(() => document.documentElement.getAttribute("data-design")))
            .toBe(look.design);
          const made = await frame?.evaluate((tokens) => {
            const element = document.createElement("div");
            document.body.append(element);
            const found: Record<string, string> = {};
            for (const { name, property } of tokens) {
              element.style.setProperty(property, `var(${name})`);
              found[name] = getComputedStyle(element).getPropertyValue(property);
              element.style.removeProperty(property);
            }
            element.remove();
            return found;
          }, RESOLVABLE);
          expect(Object.keys(made ?? {})).toHaveLength(RESOLVABLE.length);
          // What the browser resolved, in the form to read; a plain hex or a colour's name is shown
          // as it is written.
          const hand = expectedTokens({ ...look, scheme });
          const expectedShown = Object.fromEntries(
            RESOLVABLE.map(({ name }) => {
              const writtenAs = hand.get(name) ?? "";
              return [
                name,
                /^(?:#[0-9a-f]{6}|[a-z]+)$/i.test(writtenAs)
                  ? writtenAs
                  : readableColours(made?.[name] ?? ""),
              ];
            }),
          );
          // The panel reads the look when it is handed it, which may be after the frame has it.
          await expect
            .poll(async () => {
              const now = await shownValues(page);
              return Object.fromEntries(RESOLVABLE.map(({ name }) => [name, now[name]]));
            })
            .toEqual(expectedShown);
          const shown = await shownValues(page);
          // A plain hex is the colour the frame resolved, in another notation.
          for (const { name } of RESOLVABLE) {
            const writtenAs = hand.get(name) ?? "";
            if (!/^#[0-9a-f]{6}$/i.test(writtenAs)) continue;
            const [red, green, blue] = [1, 3, 5].map((at) =>
              Number.parseInt(writtenAs.slice(at, at + 2), 16),
            );
            expect(made?.[name], name).toBe(
              `rgb(${String(red)}, ${String(green)}, ${String(blue)})`,
            );
          }
          for (const { name } of RESOLVABLE) {
            expect(shown[name], name).not.toMatch(/light-dark\(|color-mix\(|var\(|color\(srgb/);
          }
          // Exactly, for one that is mixed: the glass surface is 42% of the surface colour.
          if (look.design === "glass") {
            expect(shown["--idg-surface-background"]).toMatch(/^rgb\(\d+ \d+ \d+ \/ 0\.42\)$/);
          }
          // A second form is there for what a function wrote, and for no other.
          const noted = await page.evaluate(() =>
            [...document.querySelectorAll(".inspect-row")]
              .filter((row) => row.querySelector(".inspect-written") !== null)
              .map((row) => row.querySelector("dt")?.textContent ?? ""),
          );
          expect(noted.sort()).toEqual(
            TOKEN_NAMES.filter((name) => {
              const writtenAs = hand.get(name) ?? "";
              return (
                RESOLVABLE.some((token) => token.name === name) &&
                /light-dark\(|color-mix\(|var\(|calc\(/i.test(writtenAs) &&
                shown[name] !== writtenAs
              );
            }).sort(),
          );
          // The two the issue's reviewer named, as the browser makes them for this scheme.
          if (look.design === "glass") {
            expect(shown["--idg-surface-border-color"]).toBe(
              scheme === "dark" ? "rgb(255 255 255 / 0.22)" : "rgb(255 255 255 / 0.75)",
            );
          }
          // What the look writes stays beside what is shown, where they differ.
          const written = await writtenValues(page, { ...look, scheme });
          const expected = expectedTokens({ ...look, scheme });
          expect(written).toEqual(
            Object.fromEntries(TOKEN_NAMES.map((name) => [name, expected.get(name)])),
          );
        },
      );
    }
  }

  test(
    "read a second form once, after a comma, as one text with its value, and draw it muted",
    TAG,
    async ({ page }) => {
      await openInspector(
        page,
        inspectingIn({
          theme: "ember",
          design: "glass",
          layout: "top-bar",
          ux: "comfortable",
          scheme: "dark",
        }),
      );
      await filterField(page).fill("--idg-surface-border-color");
      const row = box(page).locator(".inspect-row");
      await expect(row).toHaveCount(1);
      const text = (await row.locator(".inspect-value").textContent()) ?? "";
      expect(text.replace(/\s+/g, " ").trim()).toBe(
        "rgb(255 255 255 / 0.22), written as light-dark(rgb(255 255 255 / 0.75), rgb(255 255 255 / 0.22))",
      );
      const colours = await row.evaluate((element) => {
        const reference = (variable: string) => {
          const probe = document.createElement("div");
          probe.style.color = `var(${variable})`;
          element.append(probe);
          const colour = getComputedStyle(probe).color;
          probe.remove();
          return colour;
        };
        const colourOf = (selector: string) => {
          const found = element.querySelector(selector);
          if (found === null) throw new Error(`no ${selector}`);
          return getComputedStyle(found).color;
        };
        return {
          value: colourOf(".inspect-value > .inspect-text > code"),
          written: colourOf(".inspect-written"),
          text: reference("--idg-color-text"),
          muted: reference("--idg-color-text-muted"),
        };
      });
      expect(colours.value).toBe(colours.text);
      expect(colours.written).toBe(colours.muted);
    },
  );

  test(
    "name what is resolved and what is as written, in a line of the panel",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      await expect(page.locator(".inspect-resolved-note")).toHaveText(
        "Colours, shadows and gradients are shown as the browser resolves them for this look, with what the look writes beside them; every other value is shown as written, since what a length or a font comes to depends on where it is used.",
      );
    },
  );

  test(
    "follow an address change and back and forward through the history",
    TAG,
    async ({ page }) => {
      const first = {
        theme: "ember",
        design: "glass",
        layout: "top-bar",
        ux: "comfortable",
        scheme: "dark",
      } as const;
      const second = {
        theme: "citrus",
        design: "soft",
        layout: "top-bar",
        ux: "comfortable",
        scheme: "light",
      } as const;
      const values = (look: Look) => {
        const expected = expectedTokens(look);
        return Object.fromEntries(TOKEN_NAMES.map((name) => [name, expected.get(name)]));
      };
      await openInspector(page, inspectingIn(first));
      await expect.poll(() => writtenValues(page, first)).toEqual(values(first));
      const resolved = (await shownValues(page))["--idg-surface-border-color"];
      await page.evaluate((hash) => {
        window.location.hash = hash;
      }, inspectingIn(second).slice("/sandbox/".length));
      await expect.poll(() => writtenValues(page, second)).toEqual(values(second));
      expect((await shownValues(page))["--idg-surface-border-color"]).not.toBe(resolved);
      await page.goBack();
      await expect.poll(() => writtenValues(page, first)).toEqual(values(first));
      expect((await shownValues(page))["--idg-surface-border-color"]).toBe(resolved);
      await page.goForward();
      await expect.poll(() => writtenValues(page, second)).toEqual(values(second));
    },
  );
});

test.describe("the token inspector to browse", () => {
  const WHOLE_ROWS = [
    { width: 1440, height: 900, rows: 8 },
    { width: 390, height: 844, rows: 4 },
  ] as const;
  for (const { width, height, rows: wanted } of WHOLE_ROWS) {
    test(
      `shows at least ${String(wanted)} whole rows at once at ${String(width)}x${String(height)}, in a box tied to the window, at the top of the list and part way down it`,
      TAG,
      async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openInspector(
          page,
          `${INSPECTING}&idg-ux=comfortable`
            .replace("/sandbox/#", "/sandbox/?idg-ux=comfortable#")
            .replace("&idg-ux=comfortable", ""),
        );
        const size = await box(page).boundingBox();
        expect(Math.round(size?.height ?? 0)).toBe(
          Math.round(Math.max(384, Math.min(0.7 * height, 768))),
        );
        const whole = () =>
          page.evaluate(() => {
            const region = document.querySelector(".sandbox-inspect-box");
            const band = document.querySelector(".inspect-filter");
            if (!region || !band) throw new Error("no box");
            const top = band.getBoundingClientRect().bottom;
            const bottom = region.getBoundingClientRect().bottom - region.clientTop;
            return [...region.querySelectorAll(".inspect-row")].filter((row) => {
              const rect = row.getBoundingClientRect();
              return rect.top >= top - 0.5 && rect.bottom <= bottom + 0.5;
            }).length;
          });
        expect(await whole()).toBeGreaterThanOrEqual(wanted);
        await box(page).evaluate((region) => {
          region.scrollTop = region.scrollHeight / 2;
        });
        expect(await whole()).toBeGreaterThanOrEqual(wanted);
      },
    );
  }

  test(
    "has group headings one level under the section's heading, and names that can break after each hyphen",
    TAG,
    async ({ page }) => {
      await openInspector(page);
      expect(await page.locator(".sandbox-inspect h2").count()).toBe(1);
      expect(await page.locator(".sandbox-inspect h4").count()).toBe(0);
      expect(await box(page).locator("h3").count()).toBe(TOKEN_MANIFEST.length);
      const name = await page.evaluate(() => {
        const code = [...document.querySelectorAll(".inspect-row dt code")].find(
          (candidate) => candidate.textContent === "--idg-elevation-sm",
        );
        return [...(code?.childNodes ?? [])]
          .map((node) => (node.nodeName === "WBR" ? "<wbr>" : node.textContent))
          .join("");
      });
      expect(name).toBe("--idg-<wbr>elevation-<wbr>sm");
    },
  );

  test(
    "adds to the page only the height of its box, however long its list is: no row's hidden words reach the page",
    TAG,
    async ({ page }) => {
      await openPage(page, CLOSED);
      const height = () => page.evaluate(() => document.documentElement.scrollHeight);
      const closed = await height();
      await toggle(page).click();
      await expect(rows(page).first()).toBeVisible();
      const region = await box(page).boundingBox();
      expect(await height()).toBeLessThanOrEqual(closed + Math.ceil(region?.height ?? 0) + 1);
    },
  );

  test(
    "keeps its sticky band to the box's own surface, and the band small",
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openInspector(page);
      const seen = await page.evaluate(() => {
        const region = document.querySelector(".sandbox-inspect-box");
        const band = document.querySelector(".inspect-filter");
        if (!region || !band) throw new Error("no box");
        return {
          height: band.getBoundingClientRect().height,
          band: getComputedStyle(band).backgroundColor,
          region: getComputedStyle(region).backgroundColor,
        };
      });
      expect(seen.height).toBeLessThan(110);
      expect(seen.band).toBe(seen.region);
      expect(seen.band).not.toBe("rgba(0, 0, 0, 0)");
    },
  );
});
