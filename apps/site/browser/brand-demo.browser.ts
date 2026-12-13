import { readFileSync } from "node:fs";
import { generateBrandTheme, parseBrandKit } from "@identgineer/brand/edit";
import { emitBrandThemeCss } from "@identgineer/brand/emit";
import { contrastRatio, relativeLuminance } from "@identgineer/tokens";
import { REGISTRY } from "@identgineer/variations";
import { expect, test } from "./fixtures";
import { hydrated } from "./pages";
import {
  DEMO_PATH,
  arrived,
  choose,
  editor,
  editorField,
  looks,
  openDemo,
  region,
  regionProperties,
  saveKit,
  saveWithPrimary,
  startNewKit,
  savedSwatches,
} from "./brand-demo-page";
import { EXAMPLE_KIT, EXAMPLE_THEME } from "../src/sandbox/brand-demo/example-kit";
import { BRAND_DEMO_TAG } from "./parts";
import { touchesOf, watchTouches } from "./tracking-demo-page";

const TAG = { tag: BRAND_DEMO_TAG };

/** The id of the last variation of a dimension, which is not the one a new session starts with. */
function otherThanDefault(dimension: "design" | "layout" | "ux"): string {
  const { variations, defaultId } = REGISTRY[dimension];
  const other = variations.map((variation) => variation.id).filter((id) => id !== defaultId);
  return other.at(-1) ?? defaultId;
}

const HARBOUR_ACCENT = "#0f766e";

function uses(page: import("@playwright/test").Page) {
  return touchesOf(page);
}

test.describe("the brand demo", () => {
  test(
    "begins with the example kit: the region wears its theme from the page's stylesheet, the editor holds it, and the page says it is a demonstration",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      await expect(page.getByText("Nothing you do here is sent to any server")).toBeVisible();
      await expect(editorField(page, "Name")).toHaveValue("Harbour Coffee");
      await expect(editorField(page, "Primary colour")).toHaveValue(HARBOUR_ACCENT);
      await expect(page.locator(".brand-kits li")).toHaveCount(1);
      // The editor's form has no width of its own, so without the guidelines beside it the host takes the column.
      const editorBox = await editor(page).boundingBox();
      const stageBox = await page.locator(".demo-stage").boundingBox();
      expect(editorBox?.width).toBe(stageBox?.width);
      const properties = await regionProperties(page);
      expect(properties["--idg-color-accent"]).toBe(HARBOUR_ACCENT);
      expect(await looks(page)).toEqual({
        region: [
          ["data-design", REGISTRY.design.defaultId],
          ["data-layout", REGISTRY.layout.defaultId],
          ["data-scheme", "light"],
          ["data-theme", "harbour-coffee"],
          ["data-ux", REGISTRY.ux.defaultId],
        ],
        root: expect.any(Array) as unknown,
      });
    },
  );

  test(
    "shows the editor's live guidelines on request only, follows what is typed in them, and hides them again when the demo starts again",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const guidelines = page.getByRole("article", { name: "Brand guidelines" });
      await expect(guidelines).toHaveCount(0);
      await page.getByRole("button", { name: "Show the live guidelines", exact: true }).click();
      await expect(guidelines.getByRole("heading", { name: "Harbour Coffee" })).toBeVisible();
      await editorField(page, "Name").fill("Harbour Tea");
      await expect(guidelines.getByRole("heading", { name: "Harbour Tea" })).toBeVisible();
      await page.getByRole("button", { name: "Hide the live guidelines", exact: true }).click();
      await expect(guidelines).toHaveCount(0);
      await page.getByRole("button", { name: "Show the live guidelines", exact: true }).click();
      await expect(guidelines).toBeVisible();
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(guidelines).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Show the live guidelines", exact: true }),
      ).toBeVisible();
    },
  );

  test(
    "follows a save: the primary colour reaches the region as custom properties, the list, the swatches and the export, and starting again brings back the example",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const before = await regionProperties(page);
      await saveWithPrimary(page, "#7c3aed");
      const after = await regionProperties(page);
      expect(after["--idg-color-accent"]).toBe("#7c3aed");
      expect(after).not.toEqual(before);
      // Every property the page wrote is a design token of the package's theme, and nothing else.
      expect(
        Object.keys(after).every((name) => name.startsWith("--idg-") || name === "color-scheme"),
      ).toBe(true);
      await expect(page.locator(".brand-kits li")).toHaveCount(1);
      await expect(savedSwatches(page)).toBeVisible();
      await expect(page.locator("idg-brand-export")).toContainText("#7c3aed");

      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(page.locator(".demo-restarted")).toHaveText(
        "Started again. Only the example kit is left, and the preview is as it was.",
      );
      expect(await regionProperties(page)).toEqual(before);
      await expect(editorField(page, "Primary colour")).toHaveValue(HARBOUR_ACCENT);
    },
  );

  test(
    "holds at most five kits: the new kit button is disabled when the store is full",
    TAG,
    async ({ page }) => {
      test.setTimeout(60_000);
      await openDemo(page);
      for (let made = 2; made <= 5; made += 1) {
        await startNewKit(page);
        await editorField(page, "Name").fill(`Kit number ${String(made)}`);
        await editorField(page, "Theme id").fill(`kit-number-${String.fromCharCode(96 + made)}`);
        await editorField(page, "Primary colour").fill("#2244aa");
        await saveKit(page);
      }
      await expect(page.locator(".brand-kits li")).toHaveCount(5);
      await expect(page.getByRole("button", { name: "New kit", exact: true })).toBeDisabled();
    },
  );

  test(
    "gives the region a look of its own, and leaves the page's, the address and the browser's storage alone",
    TAG,
    async ({ page }) => {
      await watchTouches(page);
      await openDemo(page);
      const rootBefore = (await looks(page)).root;
      const address = page.url();
      for (const [control, option] of [
        ["Design of the preview", otherThanDefault("design")],
        ["Layout of the preview", otherThanDefault("layout")],
        ["UX mode of the preview", otherThanDefault("ux")],
        ["Colour scheme of the preview", "dark"],
      ] as const) {
        await choose(page, control, option);
      }
      await expect(region(page)).toHaveAttribute("data-scheme", "dark");
      const seen = await looks(page);
      expect(seen.region.map(([name]) => name)).toEqual([
        "data-design",
        "data-layout",
        "data-scheme",
        "data-theme",
        "data-ux",
      ]);
      expect(Object.fromEntries(seen.region)).toMatchObject({
        "data-design": otherThanDefault("design"),
        "data-layout": otherThanDefault("layout"),
        "data-scheme": "dark",
        "data-ux": otherThanDefault("ux"),
      });
      expect(seen.root).toEqual(rootBefore);
      expect(page.url()).toBe(address);
      // The dark scheme is the dark block of the emitted theme: another background, set on the region.
      expect((await regionProperties(page))["--idg-color-bg"]).not.toBe("#f4fcfb");
      expect(await uses(page)).toEqual(["get localStorage", "Storage.getItem(idg:variations:v1)"]);
      await expect(region(page)).toBeVisible();
      await expect(editor(page)).toBeVisible();
    },
  );
});

/** The colours a pair of the package's used pairs are read from, as the region's custom properties give them. */
const TEXT_PAIRS = [
  ["text", "bg"],
  ["text", "bg-subtle"],
  ["text", "surface"],
  ["text-muted", "bg"],
  ["text-muted", "surface"],
  ["link", "bg"],
  ["on-accent", "accent"],
  ["on-accent-subtle", "accent-subtle"],
] as const;
const INDICATOR_PAIRS = [
  ["focus-ring", "bg"],
  ["border-strong", "bg"],
] as const;

// Colours chosen to be the hardest for a generator: the extremes of lightness, a colour as bright as
// text can be, and mid greys, where a text colour needs the most adjustment.
const EXTREME_PRIMARIES = [
  "#ffffff",
  "#000000",
  "#ffff00",
  "#808080",
  "#fefefe",
  "#0000ff",
] as const;

/** A colour as `#rrggbb`, from what the browser computes. */
async function drawnColours(page: import("@playwright/test").Page) {
  const names = [...new Set([...TEXT_PAIRS, ...INDICATOR_PAIRS].flat())];
  return page.evaluate((names) => {
    const hex = (value: string): string => {
      const channels = /\d+(\.\d+)?/g;
      const [red = 0, green = 0, blue = 0] = (value.match(channels) ?? []).map(Number);
      return `#${[red, green, blue].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
    };
    const region = document.querySelector(".brand-region");
    const inner = document
      .querySelector(".brand-region idg-button[variant='primary']")
      ?.shadowRoot?.querySelector("button");
    if (region === null || inner === null || inner === undefined) throw new Error("not drawn");
    const read = (element: Element) => getComputedStyle(element);
    return {
      region: { text: hex(read(region).color), background: hex(read(region).backgroundColor) },
      primary: { text: hex(read(inner).color), background: hex(read(inner).backgroundColor) },
      properties: Object.fromEntries(
        names.map((name) => [
          name,
          hex(
            (() => {
              const probe = document.createElement("i");
              probe.style.color = `var(--idg-color-${name})`;
              region.append(probe);
              const colour = getComputedStyle(probe).color;
              probe.remove();
              return colour;
            })(),
          ),
        ]),
      ),
    };
  }, names);
}

test.describe("the generated theme on the page", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(
      `keeps every pair of colours the components draw at its contrast in the ${scheme} scheme, whatever primary colour is saved`,
      TAG,
      async ({ page }) => {
        test.setTimeout(90_000);
        await openDemo(page);
        await choose(page, "Colour scheme of the preview", scheme);
        const problems: string[] = [];
        // The example's own page colour, which a kit of another primary colour does not share: if
        // the saved theme did not reach the region, every ratio below would be the example's.
        const example = (await drawnColours(page)).properties["bg"];
        for (const primary of EXTREME_PRIMARIES) {
          await saveWithPrimary(page, primary);
          await expect(region(page)).toHaveAttribute("data-scheme", scheme);
          await arrived(page);
          const drawn = await drawnColours(page);
          if (drawn.properties["bg"] === example)
            problems.push(`${primary}: the region still wears the example's page colour`);
          const pageLight = relativeLuminance(drawn.properties["bg"] ?? "#000000");
          const text = relativeLuminance(drawn.properties["text"] ?? "#000000");
          if ((scheme === "dark") !== pageLight < text) {
            problems.push(
              `${primary}: the ${scheme} scheme draws text ${text < pageLight ? "darker" : "lighter"} than its page`,
            );
          }
          const check = (what: string, first: string, second: string, minimum: number) => {
            const ratio = contrastRatio(first, second);
            if (ratio < minimum) {
              problems.push(
                `${primary} ${what}: ${ratio.toFixed(2)}:1 is below ${String(minimum)}:1`,
              );
            }
          };
          for (const [foreground, background] of TEXT_PAIRS) {
            check(
              `${foreground} on ${background}`,
              drawn.properties[foreground] ?? "",
              drawn.properties[background] ?? "",
              4.5,
            );
          }
          for (const [foreground, background] of INDICATOR_PAIRS) {
            check(
              `${foreground} on ${background}`,
              drawn.properties[foreground] ?? "",
              drawn.properties[background] ?? "",
              3,
            );
          }
          check("the region's text on its page", drawn.region.text, drawn.region.background, 4.5);
          check(
            "the primary button's text on its fill",
            drawn.primary.text,
            drawn.primary.background,
            4.5,
          );
        }
        expect(problems).toEqual([]);
      },
    );
  }
});

test.describe("the export of the saved kit", () => {
  test(
    "downloads the stylesheet the package emits for the saved kit, whole, and the same again for the kit as saved after a change",
    TAG,
    async ({ page }) => {
      await openDemo(page);
      const saved = async (): Promise<{ name: string; text: string }> => {
        const download = page.waitForEvent("download");
        await page
          .locator("idg-brand-export")
          .getByRole("button", { name: /^Download.*(stylesheet|CSS)/i })
          .click();
        const taken = await download;
        const path = await taken.path();
        return { name: taken.suggestedFilename(), text: readFileSync(path, "utf8") };
      };
      const first = await saved();
      expect(first).toEqual({ name: "harbour-coffee.css", text: emitBrandThemeCss(EXAMPLE_THEME) });

      await saveWithPrimary(page, "#7c3aed");
      const changed = parseBrandKit({
        id: EXAMPLE_KIT.id,
        name: EXAMPLE_KIT.name,
        tagline: EXAMPLE_KIT.tagline,
        colors: { primary: "#7c3aed", secondary: "#c2410c" },
        typography: EXAMPLE_KIT.typography,
        corners: EXAMPLE_KIT.corners,
        tone: EXAMPLE_KIT.tone,
      });
      if (!changed.ok) throw new Error("the kit of the test is not a kit");
      expect(await saved()).toEqual({
        name: "harbour-coffee.css",
        text: emitBrandThemeCss(generateBrandTheme(changed.kit)),
      });
    },
  );
});

/** Every request the browser makes from now on, as `METHOD origin+path`, for the whole of a test. */
function recordRequests(context: import("@playwright/test").BrowserContext): string[] {
  const sent: string[] = [];
  context.on("request", (request) => {
    const { origin, pathname } = new URL(request.url());
    sent.push(`${request.method()} ${origin}${pathname}`);
  });
  return sent;
}

/** A request for a file of the site's own: its page, its stylesheets and scripts, and its icon. */
const OWN_FILE =
  /^GET http:\/\/127\.0\.0\.1:\d+(\/sandbox\/brand\/|\/assets\/[\w.-]+|\/build\/[\w.-]+\.js)$/;

test.describe("what the demo touches", () => {
  test(
    "touches nothing of the page's, from the first script to the last: no request but its own files, no storage but the variations bootstrap's one read, no cookie, address or console",
    TAG,
    async ({ page, context }) => {
      test.setTimeout(90_000);
      await watchTouches(page);
      const sent = recordRequests(context);
      await openDemo(page);
      await saveWithPrimary(page, "#7c3aed");
      await startNewKit(page);
      await editorField(page, "Name").fill("Second kit");
      await editorField(page, "Theme id").fill("second-kit");
      await editorField(page, "Primary colour").fill("#aa2244");
      await saveKit(page);
      await page.getByRole("button", { name: /^Edit Harbour Coffee/ }).click();
      for (const [control, value] of [
        ["Design of the preview", otherThanDefault("design")],
        ["Layout of the preview", otherThanDefault("layout")],
        ["UX mode of the preview", otherThanDefault("ux")],
        ["Colour scheme of the preview", "dark"],
      ] as const) {
        await choose(page, control, value);
      }
      const download = page.waitForEvent("download");
      await page
        .locator("idg-brand-export")
        .getByRole("button", { name: /^Download.*(stylesheet|CSS)/i })
        .click();
      await download;
      await page.getByRole("button", { name: "Start again", exact: true }).click();
      await expect(page.locator(".brand-kits li")).toHaveCount(1);

      expect(await uses(page)).toEqual(["get localStorage", "Storage.getItem(idg:variations:v1)"]);
      expect(sent.filter((request) => !OWN_FILE.test(request))).toEqual([]);
      expect(new URL(page.url()).search).toBe("");
      expect(new URL(page.url()).hash).toBe("");
    },
  );
});

const CLIENT_BUILD = "**/build/site.esm.js";
const TARGETS = [
  ".brand-kits",
  "idg-brand-editor",
  "idg-brand-swatches.brand-demo-colours",
  "idg-brand-export",
  ".brand-controls",
  ".brand-region",
  ".demo-section:last-of-type",
] as const;

async function recordShifts(page: import("@playwright/test").Page): Promise<void> {
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) shifts.push(shift.value);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

function boxes(page: import("@playwright/test").Page): Promise<Record<string, number[] | null>> {
  return page.evaluate(async (targets) => {
    await document.fonts.ready;
    return Object.fromEntries(
      targets.map((selector) => {
        const element = document.querySelector(selector);
        if (element === null) return [selector, null];
        const box = element.getBoundingClientRect();
        return [selector, [box.x, box.y + window.scrollY, box.width, box.height].map(Math.round)];
      }),
    );
  }, TARGETS);
}

// The page is drawn on the server as a new session shows it. What the script does when it takes the
// page over (the editor and the other components load, the region is given its properties) shifts
// nothing in the page's first screens and registers no layout shift. Two components finish their
// own drawing when they load, and each is far below the first screens: the editor's preview grows by
// a few pixels, and the preview's table (`idg-table`) gains the padding of its cells, which the
// component adopts as a stylesheet only once it has loaded. So the blocks are held to the same
// columns throughout, and to the same places down to the editor's end, where the page is long.
for (const [width, height] of [
  [390, 844],
  [1024, 768],
  [1440, 900],
] as const) {
  test(
    `keeps the first screens and every column where the server drew them when the script takes over, at ${String(width)}px, with no layout shift`,
    TAG,
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      await recordShifts(page);
      await page.route(CLIENT_BUILD, (route) =>
        route.fulfill({ contentType: "text/javascript", body: "" }),
      );
      await page.goto(DEMO_PATH);
      const drawn = await boxes(page);
      await page.unroute(CLIENT_BUILD);
      await page.goto(DEMO_PATH);
      const before = await page.evaluate(
        () => (window as unknown as { shifts: number[] }).shifts.length,
      );
      await hydrated(page, "site-brand-demo-page");
      await expect(editor(page).getByRole("button", { name: "Save brand kit" })).toBeVisible();
      const taken = await boxes(page);
      const columns = (all: Record<string, number[] | null>) =>
        Object.fromEntries(
          Object.entries(all).map(([name, box]) => [name, box === null ? null : [box[0], box[2]]]),
        );
      expect(columns(taken)).toEqual(columns(drawn));
      for (const name of [".brand-kits", "idg-brand-editor"]) {
        expect(taken[name]?.slice(0, 3), name).toEqual(drawn[name]?.slice(0, 3));
      }
      const total = await page.evaluate(() =>
        (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0),
      );
      expect(before).toBeGreaterThanOrEqual(0);
      expect(total).toBe(0);
    },
  );
}
